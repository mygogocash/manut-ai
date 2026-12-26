// The team in the side menu (item 381a; docs/design/team-first, step 2): My team's heading, which opens the page, and under it Manut, each
// member and each character as a row, the way a chat app lists people: a face, a name, a time and one line with what that person is doing.
// What a row says is teamMenu.ts's to decide, from the same rows My team draws (pages/teamRows.ts), so the two never tell different things
// of one member. This file draws it, and says where a press goes:
//
// - Someone who waits for the person: to what waits, in the chat that asks it. With that chat on screen already, on to their own place.
// - Manut: the lead's chat, with Manut answering as Manut.
// - A member: their page on My team, as the command menu opens them (docs/decisions, 11 Dec, item 359). On the live service a member's own
//   chat takes no message yet (runtime/http/host.ts, `chat.send`), so a row that opened it would lead nowhere. A person who only helps at
//   the workspace has no member's page to open, so they get the chat, as they do from the command menu.
// - A character: the lead's chat, with Manut talking as that character.
//
// Nothing here is read out as it changes: My team's own live region and the notices do that, and a menu that said every change of every
// member would never be quiet.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { lookOf } from "@manut/faces";
import { useConnection } from "../app/connection";
import { dayTime } from "../app/time";
import { useNow } from "../elsewhere/useNow";
import { t } from "../i18n";
import { BUDDY } from "../lib/lead";
import { helpedShop } from "../lib/shops";
import { useFocusBack } from "../pages/focusBack";
import { useJobList } from "../pages/jobList";
import { showMember } from "../pages/memberShown";
import { useSharedPause } from "../pages/pauseShared";
import { clearSpecialistOrigin } from "../pages/specialistPath";
import { teamRows } from "../pages/teamRows";
import { tileWord } from "../pages/teamTiles";
import { memberRoute } from "../palette/registry";
import { runtimeKind } from "../runtime";
import { requestOpenStudio, setActiveCharacterId, useCharacterList } from "../runtime/characters";
import { useCacheView } from "../runtime/link";
import { folderKey } from "../state/chatKeys";
import { selectSidebarBots, useStore } from "../state/store";
import { Avatar, DrawnFace } from "../ui";
import { Icon } from "../ui/icons";
import type { SideRow } from "./menu";
import { litRow, TEAM_ROWS, teamMenu, type TeamMenuRow } from "./teamMenu";
import "./teamList.css";

const FACE = 36;

/** A row's test id: Manut's, a member's or a character's. */
const testId = (r: TeamMenuRow) => (r.kind === "lead" ? "menu-manut" : `menu-${r.kind}-${r.id}`);

function Row({ row: r, lit, onOpen }: { row: TeamMenuRow; lit: boolean; onOpen: () => void }) {
  return (
    <li data-flip={r.row}>
      <button type="button" className="sb-mem" aria-current={lit ? "page" : undefined} aria-label={r.label} title={r.label} onClick={onOpen} data-testid={testId(r)}>
        {/* Manut's own face stands in until the member who leads is known */}
        {r.look ? <DrawnFace look={lookOf(r.look)} size={FACE} /> : <Avatar bot={r.id || BUDDY} size={FACE} state={r.face ?? undefined} />}
        <span className="sb-mem-w">
          <span className="sb-mem-l">
            <span className="sb-mem-n">{r.name}</span>
            {r.time && <span className="sb-mem-at">{r.time}</span>}
          </span>
          <span className="sb-mem-l">
            <span className="sb-mem-t">{r.line}</span>
            {r.dot && <span className={`sb-mem-dot ${r.dot}${r.moving ? " moving" : ""}`} aria-hidden="true" />}
          </span>
        </span>
      </button>
    </li>
  );
}

/** A read that failed, in a line, with the way to try it again. The button stays while it is tried, so the keyboard stays on it. */
function Failed({ say, trying = false, onRetry, id }: { say: string; trying?: boolean; onRetry: () => void; id: string }) {
  return (
    <div className="sb-team-note" data-testid={id}>
      <span>{say}</span>
      <button type="button" className="sb-more-chats" aria-disabled={trying || undefined} onClick={trying ? undefined : onRetry} data-testid={`${id}-retry`}>
        {trying ? tileWord("checking") : t("team.load.retry")}
      </button>
    </div>
  );
}

/** The team for the workspace on show. `current` is the row the place open lights (menu.ts `currentRow`), and `lead` the member whose chat
 *  Manut's row opens (`homeBot`). What is unfolded, when the rows were last live and a try that is running are one workspace's, so another
 *  one starts afresh. */
export function TeamList({ current, lead }: { current: SideRow | null; lead: string | null }) {
  const shop = useStore().shops.current;
  return <ShopTeam key={shop ?? ""} shop={shop} current={current} lead={lead} />;
}

function ShopTeam({ shop, current, lead }: { shop: string | null; current: SideRow | null; lead: string | null }) {
  const s = useStore();
  const now = useNow(true, 60_000);
  const conn = useConnection();
  const cache = useCacheView();
  const pause = useSharedPause(shop);
  const { jobs, read: jobsRead, trying: tryingJobs, reload: reloadJobs } = useJobList();
  const { characters, failed: charactersFailed, reload: reloadCharacters } = useCharacterList(shop ?? "");
  const [all, setAll] = useState(false);
  const [trying, setTrying] = useState(false);
  const helping = !!helpedShop(s.shops);

  // The connection has been gone for more than a moment (app/connection.ts), so a read still on its way is one that will not come.
  const lost = conn.offline || conn.trouble;
  const live = conn.open && !lost;
  const read = s.botsRead === "pending" && lost ? "failed" : s.botsRead;
  const failed = read === "failed";
  // The members were read and what they are doing was not. Without a connection that is what the line above the rows says already, and
  // there is nothing to try.
  const jobsFailed = read === "read" && jobsRead === "failed" && live;

  // Manut has a row whoever the list names: it is the way to the lead's chat.
  const listed = selectSidebarBots(s);
  const unlisted = listed.some((b) => b.name === lead) ? undefined : s.bots.find((b) => b.name === lead);
  const members = teamRows(s, {
    members: unlisted ? [unlisted, ...listed] : listed,
    jobs,
    jobsRead,
    pausedSince: pause?.paused ? pause.since : null,
    pausedMembers: pause?.pausedMembers,
  });
  const { rows, folded } = teamMenu({ read, members, lead, characters, nowMs: now, live, all });
  const lit = litRow(current, rows);

  // When the rows last followed the runtime, for the line that says so once they cannot. A kept copy knows its own time.
  const lastLive = useRef<number | null>(null);
  useEffect(() => {
    if (live && read === "read") lastLive.current = Date.now();
  });
  const asOf = !lost || read !== "read" ? null : cache?.kind === "showing" ? cache.at : lastLive.current;

  const list = useRef<HTMLUListElement>(null);
  const heading = useRef<HTMLButtonElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const buttons = () => [...(list.current?.querySelectorAll<HTMLElement>("button") ?? [])];
  // The first row Show more draws takes the focus when the button had it: the button goes as it is pressed, which would leave it nowhere.
  const growing = useRef(false);
  useEffect(() => {
    if (!all || !growing.current) return;
    growing.current = false;
    buttons()[TEAM_ROWS]?.focus();
  }, [all]);
  // The row the keyboard is on can leave: a member who starts to work moves up, which may fold the last row away, and a member can leave
  // the team. The keyboard goes on to Show more, which the row is behind now, or else to the heading, as Needs you does for its cards
  // (pages/needsHooks.ts `useNeedsFocus`). React says nothing of a blur that its own drawing caused, so `held` still names the row then.
  const held = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!held.current || held.current.isConnected) return;
    held.current = null;
    if (document.activeElement === document.body && !heading.current?.closest("[inert]")) (more.current ?? heading.current)?.focus();
  });
  // A note goes once its read worked, and Try again with it: the keyboard goes on to the first of what was read.
  useFocusBack(failed, () => buttons()[0] ?? null);
  useFocusBack(jobsFailed, () => buttons()[0] ?? null);
  useFocusBack(charactersFailed, () => buttons()[rows.findIndex((r) => r.kind === "character")] ?? heading.current);

  /** The chat in the main column, by the key its asks are kept under. */
  const here = s.ui.view !== "chat" || s.selectedBot === null ? null : s.ui.thread ? folderKey(s.selectedBot, s.ui.thread) : s.selectedBot;
  const open = (r: TeamMenuRow) => {
    if (r.kind === "character") {
      setActiveCharacterId(shop ?? "", r.id);
      s.openManut();
      return;
    }
    if (r.kind === "lead") setActiveCharacterId(shop ?? "", null);
    const m = members.find((x) => x.name === r.id);
    // What waits comes first. With its chat on screen already the press goes on, unless that chat is where the row leads anyway: Manut's.
    if (m?.look && (m.lookIn !== here || (r.kind === "lead" && here === lead))) {
      m.look();
      return;
    }
    if (r.kind === "lead") {
      // a press before the team was read waits for it, and one after a failed read asks for it again (state/createStore.ts `openManut`)
      s.openManut();
      return;
    }
    clearSpecialistOrigin(shop);
    memberRoute(helping, { page: s.openMemberPage, chat: (bot) => void s.selectBot(bot) })(r.id);
  };

  // Adding is the owner's. Where the runtime lets them choose the team, + adds a member, and a character starts from that same dialog;
  // Practice's team is fixed, so there it makes a character.
  const chooses = pause ? pause.templates !== undefined : runtimeKind() === "http";
  const add = helping
    ? null
    : chooses
      ? { label: t("team.add.tile"), open: () => s.openAddMember(null) }
      : {
          label: t("char.new"),
          open: () => {
            requestOpenStudio(null);
            s.openPage("team");
          },
        };

  return (
    <section className="sb-team">
      <div className="sb-team-head">
        <button
          ref={heading}
          type="button"
          className="sb-team-h"
          id="menu-team-h"
          aria-current={lit === "team" ? "page" : undefined}
          onClick={() => {
            // from a member's page it goes back to the team, as Back there does
            showMember(shop, null);
            s.openPage("team");
          }}
          data-testid="menu-team"
        >
          <span className="nav-t">{t("menu.myTeam")}</span>
          <Icon name="chevron-right" />
        </button>
        {add && (
          <button type="button" className="ib" aria-label={add.label} title={add.label} onClick={add.open} data-testid="menu-team-add">
            <Icon name="plus" />
          </button>
        )}
      </div>
      {asOf !== null && (
        <p className="sb-team-asof" data-testid="menu-team-asof">
          {t("team.tile.asOf", { time: dayTime(asOf, now) })}
        </p>
      )}
      <ul
        ref={list}
        className="sb-team-list"
        aria-labelledby="menu-team-h"
        data-flip-list
        onFocusCapture={(e) => {
          held.current = e.target;
        }}
        onBlurCapture={() => {
          held.current = null;
        }}
      >
        {rows.map((r) => (
          <Row key={r.row} row={r} lit={lit === r.row} onOpen={() => open(r)} />
        ))}
      </ul>
      {read === "pending" && (
        <div className="sb-skel-list" aria-busy="true" aria-label={t("team.loading")} data-testid="menu-team-loading">
          {[0, 1, 2].map((i) => (
            <span key={i} className="sb-skel mo-loading" />
          ))}
        </div>
      )}
      {failed && (
        <Failed
          id="menu-team-failed"
          say={t("team.load.errorTitle")}
          trying={trying}
          onRetry={() => {
            setTrying(true);
            void s.reloadBots().finally(() => setTrying(false));
          }}
        />
      )}
      {jobsFailed && <Failed id="menu-jobs-failed" say={t("menu.team.jobsFailed")} trying={tryingJobs} onRetry={reloadJobs} />}
      {charactersFailed && <Failed id="menu-characters-failed" say={t("char.loadFailed")} onRetry={reloadCharacters} />}
      {folded > 0 && (
        <button
          ref={more}
          type="button"
          className="sb-more-chats"
          aria-label={t("menu.team.more", { n: folded })}
          onClick={(e) => {
            growing.current = document.activeElement === e.currentTarget;
            setAll(true);
          }}
          data-testid="menu-team-more"
        >
          {t("menu.showMore", { n: folded })}
        </button>
      )}
    </section>
  );
}
