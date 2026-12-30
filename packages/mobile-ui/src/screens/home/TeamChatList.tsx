// Team-first Home UI sections (item 387a Part 1; docs/design/team-first/README.md, step 8):
// - `HomeNewsSentence`: one sentence of news about the team after the greeting, where names and counts only open
//   and never answer an ask;
// - `HomeNeedsList`: follow-up waiting rows (items 2..3 oldest first) and "See all N" under the greeting when more
//   than one ask waits (item 1 stays in the stationary `phone-home-needs` card above the greeting);
// - `TeamChatList`: the team listed the way a chat app lists people (face, name, time, what each member is doing).
//
// Colour never carries status alone: every blue or amber dot sits beside words that say the same thing.
import { Fragment, useId, useLayoutEffect, useRef, type FocusEvent, type RefObject } from "react";
import { MemberFace } from "../../frame/Face";
import { fill } from "../../strings/frame";
import type { TeamHomeWords } from "../../strings/teamHome";
import type { CardGo } from "./model";
import {
  formatNewsPart,
  HOME_NEEDS_MAX,
  type PhoneNeedsItem,
  type PhoneNewsPart,
  type PhoneTeamRow,
} from "./teamHomeModel";

const TEAM_FACE_SIZE = 36;
const NEEDS_FACE_SIZE = 32;

/** Moves focus to the next surviving button (or the section heading) when a focused row disappears during a live update. */
function useHeldSectionFocus(headingRef: RefObject<HTMLElement | null>) {
  const held = useRef<{ container: HTMLElement; button: HTMLElement; index: number } | null>(null);
  const buttonsOf = (el: HTMLElement) => (el.isConnected ? [...el.querySelectorAll<HTMLElement>("li button")] : []);
  useLayoutEffect(() => {
    const was = held.current;
    if (!was) return;
    const now = buttonsOf(was.container);
    if (was.button.isConnected) {
      was.index = now.indexOf(was.button);
      return;
    }
    held.current = null;
    if (document.activeElement === document.body || document.activeElement === null) {
      // Non-row controls (such as "See all N") carry index -1 and fall back directly to the section heading.
      const target =
        was.index < 0
          ? headingRef.current
          : (now[Math.min(was.index, now.length - 1)] ?? headingRef.current);
      target?.focus({ preventScroll: true });
    }
  });
  return {
    onFocusCapture: (e: FocusEvent<HTMLElement>) => {
      if (!(e.target instanceof HTMLElement)) return;
      const list = buttonsOf(e.currentTarget);
      held.current = { container: e.currentTarget, button: e.target, index: list.indexOf(e.target) };
    },
    onBlurCapture: () => {
      held.current = null;
    },
  };
}

export function HomeNewsSentence({
  parts,
  words,
  open,
  openNeeds,
}: {
  parts: readonly PhoneNewsPart[];
  words: TeamHomeWords;
  open: (to: NonNullable<CardGo>) => void;
  openNeeds: () => void;
}) {
  if (parts.length === 0) return null;
  return (
    <p className="hs-news" data-testid="home-news">
      {parts.map((part, index) => {
        const text = formatNewsPart(part, words);
        const gap = index > 0 ? words.news.sentenceGap : "";
        if (part.say === "nothing") {
          return (
            <Fragment key={`part-${part.say}-${index}`}>
              {gap}
              <span role="status" data-testid="home-clear">
                {text}
              </span>
            </Fragment>
          );
        }
        if (part.say === "yes" || part.say === "waiting") {
          return (
            <Fragment key={`part-${part.say}-${index}`}>
              {gap}
              <span
                role="button"
                tabIndex={0}
                className="hs-news-way hs-news-waits"
                data-testid="home-news-needs"
                onClick={openNeeds}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  if (!e.repeat) openNeeds();
                }}
              >
                {text}
              </span>
            </Fragment>
          );
        }
        if (part.say === "working" && part.who.length === 1 && part.who[0]?.go) {
          const target = part.who[0].go;
          return (
            <Fragment key={`part-${part.say}-${index}`}>
              {gap}
              <span
                role="button"
                tabIndex={0}
                className="hs-news-way"
                data-testid={`home-news-member-${part.who[0].id}`}
                onClick={() => open(target)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  if (!e.repeat) open(target);
                }}
              >
                {text}
              </span>
            </Fragment>
          );
        }
        return (
          <Fragment key={`part-${part.say}-${index}`}>
            {gap}
            <span data-testid={`home-news-${part.say}`}>{text}</span>
          </Fragment>
        );
      })}
    </p>
  );
}

/** Follow-up Needs a yes rows when more than one ask waits (item 1 is already shown in the stationary top card). */
export function HomeNeedsList({
  items,
  total,
  seeAllCount,
  words,
  open,
  onSeeAll,
}: {
  items: readonly PhoneNeedsItem[];
  total: number;
  /** Exact count displayed on "See all N" (defaults to `total` when `total > HOME_NEEDS_MAX`, or 0 to hide). */
  seeAllCount?: number;
  words: TeamHomeWords;
  open: (to: NonNullable<CardGo>) => void;
  onSeeAll?: () => void;
}) {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const holdFocus = useHeldSectionFocus(headingRef);
  // Item 0 is shown in the stationary `phone-home-needs` card at the top of Home; list the rest here without duplicating it.
  const rest = items.slice(1, HOME_NEEDS_MAX);
  const resolvedSeeAll = seeAllCount !== undefined ? seeAllCount : total > HOME_NEEDS_MAX ? total : 0;
  const showSeeAll = resolvedSeeAll > 0 && Boolean(onSeeAll);
  if (rest.length === 0 && !showSeeAll) return null;
  return (
    <section
      className="hs-needs-surface"
      aria-labelledby={headingId}
      data-testid="phone-needs-surface"
      {...holdFocus}
    >
      <div className="hs-section-head">
        <h3 id={headingId} ref={headingRef} tabIndex={-1} className="pf-day hs-section-title">
          {words.needs.heading}
        </h3>
        {showSeeAll && onSeeAll && (
          <button type="button" className="hs-see-all" onClick={onSeeAll} data-testid="phone-needs-see-all">
            {fill(words.needs.seeAll, { n: resolvedSeeAll })}
          </button>
        )}
      </div>
      {rest.length > 0 && (
        <ul className="hs-needs-list" data-testid="phone-needs-more-list">
          {rest.map((item) => {
            const sub = [item.who, item.time].filter(Boolean).join(" · ");
            const grouped =
              item.count !== undefined && item.count > 1 ? fill(words.team.moreWaiting, { n: item.count - 1 }) : null;
            const aria = [words.needs.look, item.title, grouped, sub].filter(Boolean).join(" · ");
            return (
              <li key={item.id} className="hs-needs-item">
                {item.go ? (
                  <button
                    type="button"
                    className="hs-needs-row"
                    aria-label={aria}
                    onClick={() => open(item.go!)}
                    data-testid="phone-needs-row"
                    data-needs-id={item.id}
                  >
                    <MemberFace member={item.face} state="ask" size={NEEDS_FACE_SIZE} />
                    <span className="hs-needs-main">
                      <span className="hs-needs-title">{item.title}</span>
                      {sub && <span className="hs-needs-sub">{sub}</span>}
                    </span>
                    {item.count !== undefined && item.count > 1 && (
                      <span className="hs-team-badge" aria-hidden="true" data-testid="phone-needs-row-count">
                        {item.count}
                      </span>
                    )}
                    <span className="hs-needs-look" aria-hidden="true">
                      {words.needs.look}
                    </span>
                  </button>
                ) : (
                  <div className="hs-needs-row hs-team-static" data-testid="phone-needs-row" data-needs-id={item.id}>
                    <MemberFace member={item.face} state="ask" size={NEEDS_FACE_SIZE} />
                    <span className="hs-needs-main">
                      <span className="hs-needs-title">{item.title}</span>
                      {sub && <span className="hs-needs-sub">{sub}</span>}
                    </span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** The team listed as a chat list: face, name, time, and what each member is doing right now. */
export function TeamChatList({
  rows,
  words,
  open,
}: {
  rows: readonly PhoneTeamRow[];
  words: TeamHomeWords;
  open: (to: NonNullable<CardGo>) => void;
}) {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const holdFocus = useHeldSectionFocus(headingRef);
  if (rows.length === 0) return null;
  return (
    <section className="hs-team" aria-labelledby={headingId} data-testid="phone-home-team" {...holdFocus}>
      <div className="hs-section-head">
        <h3 id={headingId} ref={headingRef} tabIndex={-1} className="pf-day hs-section-title">
          {words.team.heading}
        </h3>
      </div>
      <ul className="hs-team-list" data-testid="phone-team-list">
        {rows.map((row) => {
          const aria = [
            row.name,
            row.line,
            row.waitingCount > 1 ? fill(words.team.moreWaiting, { n: row.waitingCount - 1 }) : null,
            row.time,
          ]
            .filter(Boolean)
            .join(", ");
          const inner = (
            <>
              <MemberFace member={row.face} state={row.faceState} size={TEAM_FACE_SIZE} />
              <span className="hs-team-body">
                <span className="hs-team-top">
                  <span className="hs-team-name">{row.name}</span>
                  {row.time && <span className="hs-team-time">{row.time}</span>}
                </span>
                <span className="hs-team-bottom">
                  {row.dot && <span className={`hs-team-dot ${row.dot}`} aria-hidden="true" />}
                  <span className="hs-team-line">{row.line}</span>
                  {row.waitingCount > 0 && (
                    <span className="hs-team-badge" aria-hidden="true">
                      {row.waitingCount}
                    </span>
                  )}
                </span>
              </span>
            </>
          );
          return (
            <li key={row.id} className="hs-team-item">
              {row.go ? (
                <button
                  type="button"
                  className="hs-team-row"
                  aria-label={aria}
                  onClick={() => open(row.go!)}
                  data-testid={`phone-team-row-${row.id}`}
                  data-team-status={row.status}
                >
                  {inner}
                </button>
              ) : (
                <div
                  className="hs-team-row hs-team-static"
                  data-testid={`phone-team-row-${row.id}`}
                  data-team-status={row.status}
                >
                  {inner}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
