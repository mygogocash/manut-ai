// The parts of the Team page's view, moved out of TeamPage.tsx as they were: the tile and its menu, the grid, the suggested
// roles, the load and offline states, the top bar's buttons and the small pieces under them. TeamView in TeamPage.tsx calls the
// `member…`, `team…` and `suggested…` functions below as plain functions, not as elements, because the page's tests read the
// element tree TeamView returns and so need the tile, the menu and the grid to be in it.
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { isHexColor } from "@manut/faces";
import { Banner, Button, Skeleton, Tag } from "@manut/ui-kit";
import { t } from "../i18n";
import { useRestart } from "../sidebar/restart";
import { AskLine } from "../sidebar/Needs";
import { RestartLine } from "../sidebar/RestartLine";
import { NewThreadIcon } from "../threads/NewThreadIcon";
import { Avatar } from "../ui";
import { faceState, memberLook } from "../ui/face";
import { Icon } from "../ui/icons";
import { pauseWords } from "./pause";
import type { TeamState } from "../runtime/mission";
import type { MemberAction } from "./team";
import { columnsOf, memberAsOfLine, nextTile, MANY_MEMBERS, nameKey, TILE_TONE, tileName, tileSentence, tileWord, tileDetail, type TileDetail } from "./teamTiles";
import type { TeamAddProps, TeamPauseProps } from "./TeamPage";
import type { TeamRow } from "./teamRows";
import "./teamU5.css";

/** The three dots of the More button. */
function MoreGlyph() {
  return <Icon name="dots" />;
}

/** What a menu entry says: the flow's words for the three it names (Message, Pause, Remove…) and the sidebar's for the rest. */
function itemLabel(action: MemberAction): string {
  switch (action) {
    case "new":
      return t("team.menu.message");
    case "pin":
      return t("row.pin");
    case "unpin":
      return t("row.unpin");
    case "restart":
      return t("row.restart");
    case "start":
      return t("row.start");
    case "look":
      return t("face.edit");
    case "pause":
      return t("team.menu.pause");
    case "resume":
      return t("team.menu.resume");
    case "remove":
      return t("team.menu.remove");
  }
}

/** What a member is doing under their status, in the canvas's member states: the words (teamTiles.ts) and, quietly beside them,
 *  how long the turn has run or how many more asks wait. An ask's command is set as code, as Needs you sets it. */
function TileLine({ name, detail }: { name: string; detail: TileDetail }) {
  return (
    <span className="tt-line" data-testid={`team-line-${name}`} data-kind={detail.kind}>
      {detail.words && <span className="words">{detail.kind === "asks" ? <AskLine text={detail.words} /> : detail.words}</span>}
      {detail.meta && <span className="when">{detail.meta}</span>}
    </span>
  );
}

/** "Restarting" beside a member's status while the agent that serves them restarts (sidebar/restart.ts keeps that). */
function RestartWait({ name, start }: { name: string; start: boolean }) {
  const st = useRestart(name);
  if (st.step !== "restarting") return null;
  return (
    <span className="tag run tt-restart" role="status" data-testid={`team-restarting-${name}`}>
      {t(start ? "rs.starting" : "rs.restarting")}
    </span>
  );
}

/** Arrow keys, Home and End move the focus among the tiles, and Shift+F10 (or the menu key) opens the menu of the tile that has
 *  it. Only while the tile itself has the focus, so a key typed in a menu or a dialog is never taken. */
function gridKey(e: KeyboardEvent<HTMLElement>, onMenu: ((name: string | null) => void) | undefined) {
  const tile = (e.target as HTMLElement).closest<HTMLElement>("[data-tile]");
  if (!tile || tile !== e.target) return;
  if ((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") {
    const name = tile.dataset.member;
    if (!name || !onMenu) return;
    e.preventDefault();
    onMenu(name);
    return;
  }
  const tiles = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-tile]")];
  const next = nextTile(
    tiles.indexOf(tile),
    e.key,
    tiles.length,
    columnsOf(tiles.map((el) => el.parentElement?.offsetTop ?? 0)),
  );
  if (next === null) return;
  e.preventDefault();
  tiles[next]?.focus();
}

/** Tile-shaped blocks where the tiles will be, the count they had last time, so the grid does not jump when the team arrives. */
export function TeamSkeleton({ count }: { count: number }) {
  return (
    <Skeleton label={t("team.loading")} testId="team-skeleton">
      <div className="tgrid">
        {Array.from({ length: count }, (_, i) => (
          <span key={i} className="tt tt-skel">
            <span className="k-skel tt-skel-face" />
            <span className="k-skel" style={{ width: "58%" }} />
            <span className="k-skel" style={{ width: "36%" }} />
          </span>
        ))}
      </div>
    </Skeleton>
  );
}

/** The top bar's Add: the one primary button of the page, which says why when it cannot be pressed. */
function AddButton({ add }: { add: TeamAddProps }) {
  return (
    <Button kind="primary" className="tt-act" why={add.why ?? undefined} onClick={() => add.onOpen()} testId="team-add-open">
      {t("team.add.short")}
    </Button>
  );
}

/** Compact overflow menu for the top bar on phone widths (<= 520px): holds Pause everyone / Resume and Add in one menu so
 *  the top bar never crowds on a narrow screen while desktop keeps its direct buttons untouched (motion-shots.spec.ts). */
function TeamTopMenu({
  pause,
  add,
  state,
  paused,
  loading,
  offline,
}: {
  pause: TeamPauseProps | null;
  add: TeamAddProps | undefined;
  state: TeamState | null;
  paused: boolean;
  loading: boolean;
  offline: boolean;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open) {
      const target =
        menuRef.current?.querySelector<HTMLButtonElement>('button:not([aria-disabled="true"])') ??
        menuRef.current?.querySelector<HTMLButtonElement>("button");
      target?.focus();
    } else if (wasOpen.current && (!document.activeElement || document.activeElement === document.body)) {
      triggerRef.current?.focus();
    }
    wasOpen.current = open;
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (target && (menuRef.current?.contains(target) || triggerRef.current?.contains(target))) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const showPause = !!pause && !(state && state.members.length === 0);
  if (!showPause && !add) return null;

  const pauseDisabled = !pause || pause.ui.busy || offline || (!paused && loading);
  const pauseWhy = offline ? t("team.why.offline") : undefined;

  return (
    <div className="tt-acts-phone">
      <button
        ref={triggerRef}
        type="button"
        className="ib more tt-top-more"
        aria-label={t("team.topMenu")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        data-testid="team-top-menu-open"
      >
        <MoreGlyph />
      </button>
      {open && (
        <div
          ref={menuRef}
          className="tmenu tt-top-menu"
          role="menu"
          aria-label={t("team.topMenu")}
          data-testid="team-top-menu"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setOpen(false);
              triggerRef.current?.focus();
              return;
            }
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
            const at = items.indexOf(document.activeElement as HTMLButtonElement);
            items[(at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
          }}
        >
          {showPause && pause && (
            <div>
              <button
                type="button"
                role="menuitem"
                className="tmenu-i"
                aria-disabled={pauseDisabled || undefined}
                onClick={() => {
                  if (pauseDisabled) return;
                  setOpen(false);
                  if (paused) pause.onResume();
                  else pause.onAsk();
                }}
                data-testid={paused ? "team-top-menu-resume" : "team-top-menu-pause"}
              >
                <span className="tmenu-l">{paused ? t("pause.resume") : t("pause.button")}</span>
              </button>
              {pauseWhy && <span className="tmenu-why">{pauseWhy}</span>}
            </div>
          )}
          {add && (
            <div>
              <button
                type="button"
                role="menuitem"
                className="tmenu-i"
                aria-disabled={add.why ? true : undefined}
                onClick={() => {
                  if (add.why) return;
                  setOpen(false);
                  add.onOpen();
                }}
                data-testid="team-top-menu-add"
              >
                <span className="tmenu-l">{t("team.add.tile")}</span>
              </button>
              {add.why && <span className="tmenu-why">{add.why}</span>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** The top bar: Pause everyone or Resume, and Add. Desktop buttons keep `display: contents` so their flex geometry stays
 *  pixel-identical; on narrow screens (<= 520px) they collapse into `TeamTopMenu`. */
export function teamActs({ pause, members, add, state, paused, loading, offline }: { pause: TeamPauseProps | undefined; members: TeamRow[]; add: TeamAddProps | undefined; state: TeamState | null; paused: boolean; loading: boolean; offline: boolean }) {
  // With no one but the lead to stop (or no team at all) there is nothing to pause, so the button is not offered. Pausing can
  // be undone, so it is the kit's quiet button, drawn as the flow draws it (no border, grey words), not red, which means failed
  // (item 85i, finding 12); its question's own Pause everyone stays as the PauseAll board draws it. Offline there is no one to reach,
  // so it waits: the offline line says why. While the team's state is read it waits too, dimmed and without the kit's busy ring: the
  // question quotes that state, so it cannot be asked yet, but a ring would turn in the top bar as the tiles arrive (and flash at every
  // visit for the moment the read takes), where the arrival's spec holds the header still (e2e/motion-lists.spec.ts).
  // Add is not held to that: a team of the lead alone has nothing to pause, and it is where Add is wanted most (CodeRabbit, 5 Dec 2026).
  const drawn = pause && members.length > 0 ? pause : null;
  const pauseButton =
    drawn &&
    !(state && state.members.length === 0) &&
    (paused ? (
      <Button kind="primary" className="tt-act tt-act-wide" disabled={drawn.ui.busy || offline} onClick={drawn.onResume} testId="pause-resume">
        {t("pause.resume")}
      </Button>
    ) : (
      <Button kind="quiet" className="tt-act tt-act-wide" disabled={loading || drawn.ui.busy || offline} title={t(pauseWords(state).hint)} onClick={drawn.onAsk} testId="pause-open">
        {t("pause.button")}
      </Button>
    ));
  const addButton = drawn && add && <AddButton add={add} />;
  return pauseButton || addButton ? (
    <>
      <div className="tt-acts-desktop">
        {pauseButton}
        {addButton}
      </div>
      <TeamTopMenu pause={drawn} add={drawn ? add : undefined} state={state} paused={paused} loading={loading} offline={offline} />
    </>
  ) : undefined;
}

/** The banner over the tiles: why the last action was not taken, or that a look was saved. */
export function teamNotice(error: string | null | undefined, saved: boolean) {
  return error ? (
    <div className="banner err" role="alert" data-testid="team-action-error">
      {error}
    </div>
  ) : saved ? (
    <div className="banner ok" role="status" data-testid="team-look-saved">
      {t("face.saved")}
    </div>
  ) : null;
}

/** What one tile needs of the page around it. */
export interface TileContext {
  /** the member whose menu is open */
  menu: string | null;
  joined: string | null;
  now: number;
  twice: Set<string>;
  /** true when the team page is showing cached offline data and per-member timestamps should be shown */
  offline?: boolean;
  /** validated hex tint per member from their active look (falls back to memberLook) */
  tints?: ReadonlyMap<string, string>;
  onMenu?: (name: string | null) => void;
}

  /** One member's tile: the face, the name, the role, the status and what is going on, opening the member's own page, with the menu
   *  beside it. A plain function, so the elements are the view's own. */
function memberTile(m: TeamRow, { menu, joined, now, twice, offline, tints, onMenu }: TileContext) {
    const open = menu === m.name && !!m.menu?.length;
    const restarts = !!m.menu?.some((a) => a.action === "restart" || a.action === "start");
    const detail = tileDetail(m.line, now);
    const named = tileName(m, twice);
    const shared = twice.has(nameKey(m.displayName));
    // a member whose name is shared already carries its role after the name, which the sentence then does not say twice
    // a member just added has nothing else to show yet: its face waves, and its status line says it joined
    const fresh = joined === m.name && m.status === "idle";
    const asOfText = offline ? memberAsOfLine(m.asOf) : null;
    const signInText = m.needsSignIn ? t(m.needsSignIn === "line" ? "team.tile.needsLine" : "team.tile.needsSignIn") : null;
    const sentence = tileSentence({
      name: named,
      role: shared ? "" : m.description,
      status: m.status,
      detail,
      ...(fresh ? { word: t("team.s.joined") } : {}),
      ...(signInText || asOfText ? { extra: [signInText, asOfText] } : {}),
    });
    const rawTint = tints?.get(m.name) ?? memberLook(m.name).ground;
    const tileStyle = isHexColor(rawTint) ? ({ "--u5-tint": rawTint } as CSSProperties) : undefined;
    return (
      <li key={m.name} className="tt" style={tileStyle} data-flip={m.name} data-status={m.status} data-testid={`team-row-${m.name}`}>
        {/* the tile reads as one sentence, and opens the member; its face says its own status, the word beside it (a member just added waves while it is at rest) */}
        <button type="button" className="tt-main" onClick={m.open} aria-label={sentence} data-tile="" data-member={m.name} data-testid={`team-${m.name}`}>
          <Avatar bot={m.name} size={44} state={(fresh ? "join" : faceState(m.status)) ?? undefined} />
          <span className="tt-name">
            {named}
            {m.pinned && <span className="pinmark" role="img" aria-label={t("row.pinned")} title={t("row.pinned")} data-testid={`team-pinned-${m.name}`} />}
          </span>
          {m.description && (
            <span className="tt-role" title={m.description}>
              {m.description}
            </span>
          )}
          <span className="tt-status" data-testid={`team-status-${m.name}`}>
            <Tag tone={fresh ? "ok" : TILE_TONE[m.status]}>{fresh ? t("team.s.joined") : tileWord(m.status)}</Tag>
          </span>
          {detail && <TileLine name={m.name} detail={detail} />}
          {asOfText && (
            <span className="tt-asof" data-testid={`team-asof-${m.name}`}>
              {asOfText}
            </span>
          )}
        </button>
        {restarts && <RestartWait name={m.name} start={m.status === "offline"} />}
        {signInText && (
          <div className="tt-signin" data-testid={`team-needs-signin-${m.name}`}>
            <span className="tt-signin-t">{signInText}</span>
            {m.onConnect && (
              <button type="button" className="lk tt-signin-act" onClick={m.onConnect} data-testid={`team-connect-${m.name}`}>
                {t("team.tile.connect")}
              </button>
            )}
          </div>
        )}
        {m.look && (
          <button type="button" className="lk look tt-look" onClick={m.look} data-testid={`team-look-${m.name}`}>
            {t("home.look")}
          </button>
        )}
        {!!m.menu?.length && (
          <button
            type="button"
            className="ib more tt-more"
            // The name the tile itself uses: two members called Nok each have a More button, and a screen reader must hear whose it is
            // (CodeRabbit, 5 Dec 2026). The same for the menu and its Remove… below.
            aria-label={t("row.more", { name: named })}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => onMenu?.(open ? null : m.name)}
            data-testid={`team-more-${m.name}`}
          >
            <MoreGlyph />
          </button>
        )}
        {open && m.menu && (
          <div
            className="tmenu"
            role="menu"
            aria-label={t("row.actions", { name: named })}
            data-testid={`team-menu-${m.name}`}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onMenu?.(null);
                return;
              }
              if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
              e.preventDefault();
              const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
              const at = items.indexOf(document.activeElement as HTMLButtonElement);
              items[(at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
            }}
          >
            {m.menu.map((item) => (
              <div key={item.action} className={item.action === "remove" ? "tmenu-sep" : undefined}>
                <button
                  type="button"
                  role="menuitem"
                  className={`tmenu-i${item.action === "remove" ? " danger" : ""}`}
                  aria-disabled={item.why ? true : undefined}
                  aria-haspopup={item.action === "remove" ? "dialog" : undefined}
                  aria-label={item.action === "remove" ? t("team.menu.removeAria", { name: named }) : undefined}
                  title={item.why}
                  onClick={() => {
                    // an entry that cannot be chosen now says why and does nothing: the menu stays open, so the reason is read
                    if (item.why) return;
                    onMenu?.(null);
                    void item.run();
                  }}
                  data-testid={`team-menu-${item.action}-${m.name}`}
                >
                  {item.action === "new" && <NewThreadIcon />}
                  <span className="tmenu-l">{itemLabel(item.action)}</span>
                </button>
                {item.why && (
                  <span className="tmenu-why" data-testid={`team-menu-why-${item.action}-${m.name}`}>
                    {item.why}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
        {restarts && <RestartLine bot={{ name: m.name, display_name: m.displayName }} testId={`team-restart-line-${m.name}`} />}
      </li>
    );
}

export function teamGrid({ members, ordered, add, ctx }: { members: TeamRow[]; ordered: TeamRow[]; add: TeamAddProps | undefined; ctx: TileContext }) {
  const { onMenu } = ctx;
  return (
    <ul
      className="tgrid"
      aria-label={t("team.grid")}
      data-arrive="team"
      data-arrive-rows=":scope > li"
      data-flip-list
      data-many={members.length > MANY_MEMBERS ? "" : undefined}
      onKeyDown={(e) => gridKey(e, onMenu)}
    >
      {ordered.map((m) => memberTile(m, ctx))}
      {add && (
        <li className="tt tt-addli">
          <button
            type="button"
            className="tt-main tt-add"
            aria-disabled={add.why ? true : undefined}
            aria-describedby={add.why ? "team-add-why" : undefined}
            title={add.why ?? undefined}
            onClick={() => !add.why && add.onOpen()}
            data-tile=""
            data-testid="team-add-tile"
          >
            <span className="tt-glyph" aria-hidden="true">
              <Icon name="plus" size={20} />
            </span>
            <span className="tt-name">{t("team.add.tile")}</span>
            {add.why && (
              <span id="team-add-why" className="tt-why" data-testid="team-add-why">
                {add.why}
              </span>
            )}
          </button>
        </li>
      )}
    </ul>
  );
}

export function suggestedRoles({ members, add }: { members: TeamRow[]; add: TeamAddProps | undefined }) {
  const lead = members.find((m) => m.lead)?.name ?? null;
  // A team of Manut alone: three roles to start with, each opening the dialog on that role.
  const first = members.length === 1 && !!lead && !!add && !add.why && add.suggestions.length > 0;
  const suggest = first && add && (
    <section className="tsug" aria-labelledby="team-suggest-title" data-testid="team-suggest">
      <h2 id="team-suggest-title" className="tsug-title">
        {t("team.first.suggest")}
      </h2>
      <ul className="tgrid tsug-grid">
        {add.suggestions.slice(0, 3).map((r) => (
          <li key={r.name} className="tt">
            <button type="button" className="tt-main tt-sug" onClick={() => add.onOpen(r.name)} data-testid={`team-suggest-${r.name}`}>
              <Avatar bot={r.name} size={36} />
              <span className="tt-name">{r.displayName}</span>
              <span className="tt-role" title={r.description}>
                {r.description}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
  return suggest;
}

/** The flow's Error banner, with Try again. */
export function loadErrorBanner(onRetry: (() => void) | undefined) {
  return (
    <Banner
      tone="bad"
      icon={<Icon name="circle-alert" />}
      // The kit's Banner reads out only `say`, not its words: without it a read that fails after the page opened is silent to a screen
      // reader. Polite, since the tiles and Try again still work (CodeRabbit, 5 Dec 2026).
      say={`${t("team.load.errorTitle")}.`}
      action={
        onRetry && (
          <Button kind="secondary" onClick={onRetry} testId="team-retry">
            {t("team.load.retry")}
          </Button>
        )
      }
      testId="team-load-error"
    >
      <strong>{t("team.load.errorTitle")}.</strong> {t("team.load.errorLine")}
    </Banner>
  );
}
