// Settings › People for the shop's owner: who can use Manut AI for the shop the switcher shows, an invite for a helper, cancelling
// an invite, removing a helper, what each role can do, and the cover while the owner is away. The words and the rows are people.ts's;
// the boards are People.dc.html and StatesPeople.dc.html.
//
// Manut AI sends nothing: an invite is a link the owner sends themselves, and the page says so beside the link. Removing a helper
// asks once more in the helper's row, because it signs them out of every device and nothing brings them back; there is no Undo,
// since the API has none, and the page says they can be invited again.
//
// The views use no hooks, so a test calls them as plain functions to read their handlers. `usePeople` feeds them through a client of
// the runtime of the tab's own, as Customize › Connections does (ConnectionsPane.tsx): the helpers' names, LINE IDs, emails and
// invite links pass through the page's own state only, never the store, which is partly saved for a restart.
import { useEffect, useReducer, useRef, useState } from "react";
import { createRuntime, runtimeKind, startedRuntime, type RuntimeAdapter } from "../runtime";
import { useSignIn } from "../runtime/link";
import { draftGen } from "../app/draftScope";
import { t } from "../i18n";
import { useStore, viewedShopName } from "../state/store";
import type { Op, OpParams, OpResult, ShopLeft, ShopRow } from "../lib/protocol";
import { MAX_HELPER_NAME, MAX_HELPERS, type HelperAccess, type HelperPlace, type InviteApproval, type ShopHelper, type ShopInvite, type ShopPeople } from "../runtime/people";
import { Toggle } from "./kit";
import { formKeys } from "./formKeys";
import { focusIfLost } from "../lib/focusLost";
import { AccessChangedNotice, type AccessChangedNoticeProps } from "./AccessChangedNotice";
import {
  buildAccessSnapshot,
  createNoticeTracker,
  detectAccessTransition,
  forgetHelperPlace,
  isDepartedCode,
  recordNotice,
  rememberHelperPlace,
  type AccessTransition,
  type HelperAccessSnapshot,
} from "./helperAccess";
import { useFocusBack } from "./focusBack";
import { LOADING, load, newestOnly, unavailable, type Load } from "./load";
import { Loading } from "./Loading";
import { OwnerCodePane } from "./OwnerCodePane";
import { linkOf } from "./ownerCode";
import {
  canText,
  contactKind,
  countLine,
  coverLine,
  coverReady,
  endOfDay,
  helperLines,
  helperShopWords,
  hoursLine,
  hoursReady,
  inviteLines,
  inviteReady,
  isSelfInvite,
  nameOrHelper,
  nameTooLong,
  ownerLine,
  PEOPLE_START,
  nextExpiryDelay,
  placesFull,
  peopleDo,
  peopleReduce,
  refusalText,
  roleRows,
  todayField,
  whenText,
  type PeopleAction,
  type PeopleCalls,
  type PeopleDo,
  type PeopleUi,
} from "./people";
import "./people.css";
import { Icon } from "../ui/icons";
// A person's face (item 322): the logo's figure in a circle, wearing nothing, in a colour from their id, so it stays theirs
// when the list around them changes; the owner's alone is on the logo's own grey, which no helper is ever drawn in.
import { PersonFace } from "../ui";

/** What the page needs of what draws it: the runtime's word on the shop's people, the one form or question open, and what each
 *  button does. */
export interface PeopleProps {
  state: Load<ShopPeople>;
  ui: PeopleUi;
  nowMs: number;
  /** the shop's name as the app shows it ("" when none names it) */
  shop: string;
  /** Set when the shop shown is one the person helps at: what the page says in place of the list. Nothing is read for it. */
  only: string | null;
  dispatch: (a: PeopleAction) => void;
  /** Make invite link, in the open form (opens the live approval card first when supported) */
  onInvite: () => void;
  /** Approve the open invite approval card and create the one-time invite link */
  onApproveInvite?: () => void;
  /** Decline the open invite approval card cleanly and close the invite form */
  onDeclineInvite?: () => void;
  /** Remove, in the open question */
  onRemove: () => void;
  onCancel: (invite: string) => void;
  onCopy: (invite: string, link: string) => void;
  onCover: () => void;
  onEndCover: () => void;
  /** a helper's usual-hours switch, turned to `allowed` */
  onAllowHours: (helper: string, allowed: boolean) => void;
  /** One helper's two switches, both named every time (item 237i) */
  onAccess: (helper: string, access: HelperAccess, on: boolean) => void;
  onRetry: () => void;
  /** Set on a shop the person helps at: their own usual hours there (item 237k). Absent where nothing reads them. */
  mine?: MineProps;
  /** Helper access-change or honest refresh-failure notice (item #1134); never shown for an unchanged owner. */
  access?: AccessChangedNoticeProps;
  /** What only the page knows about the person, for the section that links a shop to their account (OwnerCodePane.tsx): whether
   *  they signed in by email, and whether this is Practice. Absent where the runtime has no link code (the page is not drawn
   *  there at all, so this is for the tests that draw the view alone). `account` is who they are signed in as: the section is keyed by
   *  it, so a code is gone when the sign-in it was asked with ends or changes. */
  link?: { email: boolean; practice: boolean; account?: string };
}

/** A helper's own usual hours at a shop they help at, with the two fields as typed, and what Save and Clear do. */
export interface MineProps {
  state: Load<HelperPlace>;
  /** the shop's owner, as the switcher names them */
  owner: string;
  from: string;
  to: string;
  busy: boolean;
  error: string | null;
  notice: string | null;
  /** True when the read that checks what a failed save stored did not work, so the shown hours may be out of date: the section offers a retry. */
  stale?: boolean;
  onFrom: (v: string) => void;
  onTo: (v: string) => void;
  onSave: () => void;
  onClear: () => void;
  /** Reads the person's own hours and permission again: after a read that failed, or once the owner has given the permission. */
  onReload: () => void;
}

const Check = () => <Icon name="check" />;

/** What the last change said, shown in the part of the page it was in. */
export function Said({ ui, at }: { ui: PeopleUi; at: PeopleUi["at"] }) {
  if (ui.at !== at) return null;
  return (
    <>
      {ui.error && (
        <p className="msg err" role="alert" data-testid={`people-${at}-error`}>
          {ui.error}
        </p>
      )}
      {ui.notice && (
        <p className="msg ok" role="status" data-testid={`people-${at}-notice`}>
          {ui.notice}
        </p>
      )}
    </>
  );
}

// ---- who can use Manut AI ----------------------------------------------------------------------------------------------------------

/** Remove, asked in the helper's row: the canvas's question, with the safe answer holding the focus. Nothing is removed until the
 *  owner says so. */
function RemoveQuestion({ h, p }: { h: ShopHelper; p: PeopleProps }) {
  const name = nameOrHelper(h.name);
  const cancel = () => p.dispatch({ type: "cancel" });
  return (
    <div className="dialog" role="dialog" aria-labelledby="people-remove-title" onKeyDown={formKeys(cancel)} data-testid="people-remove-question" data-helper={h.id}>
      <h3 id="people-remove-title">{t("people.removeTitle", { name })}</h3>
      <p>{t("people.removeEffect", { name, shop: p.shop || t("people.thisShop") })}</p>
      <p className="mut">{t("people.removeKept", { name })}</p>
      <div className="chips">
        <button key="remove-yes" type="button" className="btn danger solid" disabled={p.ui.busy} onClick={p.onRemove} data-testid="people-remove-yes">
          {t("people.removeYes", { name })}
        </button>
        <button key="remove-keep" type="button" className="btn" autoFocus disabled={p.ui.busy} onClick={cancel} data-testid="people-remove-keep">
          {t("people.removeNo", { name })}
        </button>
      </div>
    </div>
  );
}

function HelperRow({ h, p }: { h: ShopHelper; p: PeopleProps }) {
  if (p.ui.ask?.kind === "remove" && p.ui.ask.helper === h.id) return <RemoveQuestion h={h} p={p} />;
  const name = nameOrHelper(h.name);
  const [since, account] = helperLines(h, p.nowMs);
  const away = p.state.kind === "ready" ? p.state.value.away : null;
  const hours = hoursLine(h.hours);
  return (
    <div className="helper">
    <div className="rowl" data-testid="people-helper" data-helper={h.id}>
      <PersonFace id={h.id} size={40} />
      <span className="grow">
        <span className="nm">{name}</span>
        <span className="mut sub" data-testid="people-helper-since">
          {since}
        </span>
        <span className="mut sub" data-testid="people-helper-account">
          {account}
        </span>
        {h.lastSeenAt != null && (
          <span className="mut sub" data-testid="people-helper-last-here">
            {t("team.people.lastHere", { when: whenText(h.lastSeenAt, p.nowMs) })}
          </span>
        )}
        {hours && (
          <span className="mut sub" data-testid="people-helper-hours">
            {hours}
          </span>
        )}
        {/* Off until the owner turns it on for this one helper; the API checks it again on every write the helper makes. */}
        <span className="mut sub hoursgrant">
          <Toggle on={h.mayHours} label={t("people.hours.allowFor", { name })} disabled={p.ui.busy || p.ui.ask !== null} onChange={(on) => p.onAllowHours(h.id, on)} testId="people-hours-switch" />
          <span aria-hidden="true">{t("people.hours.allow")}</span>
        </span>
      </span>
      <span className="tag">{t("shops.helper")}</span>
      {away?.helperId === h.id && away.inForce && (
        <span className="tag run" data-testid="people-covering">
          {t("people.covering")}
        </span>
      )}
      <button
        type="button"
        className="btn ghost"
        disabled={p.ui.busy || p.ui.ask !== null}
        onClick={() => p.dispatch({ type: "askRemove", helper: h.id })}
        aria-label={`${t("people.remove")}: ${name}`}
        data-testid="people-remove"
      >
        {t("people.remove")}
      </button>
    </div>
    <SeesSwitches h={h} p={p} name={name} />
    </div>
  );
}

/** What the owner lets this one helper see, as two switches under their row (item 237i). Each is off until the owner turns it
 *  on, and each change goes to the API at once, which records it and answers what it now holds; the row shows that answer, never
 *  what was asked for. The switches open reads only: what a helper may approve stays approval-core's, as the table below says. */
function SeesSwitches({ h, p, name }: { h: ShopHelper; p: PeopleProps; name: string }) {
  const locked = p.ui.busy || p.ui.ask !== null;
  const row = (key: "sales" | "chats", label: "people.role.sales" | "people.role.chats", aria: "people.sees.salesAria" | "people.sees.chatsAria") => (
    <div className="seesrow" key={key}>
      <span className="grow">{t(label)}</span>
      <Toggle on={h.sees[key]} label={t(aria, { name })} disabled={locked} onChange={(on) => p.onAccess(h.id, key, on)} testId={`people-sees-${key}`} />
    </div>
  );
  return (
    <div className="sees" data-testid="people-sees" data-helper={h.id}>
      <span className="mut sub">{t("people.sees.title", { name })}</span>
      {row("sales", "people.role.sales", "people.sees.salesAria")}
      {row("chats", "people.role.chats", "people.sees.chatsAria")}
    </div>
  );
}

/** The link an invite was just made with, to copy and send: Manut AI does not send it. It is shown so it can be copied by hand
 *  where the clipboard is refused. */
export function LinkBox({ i, p }: { i: ShopInvite; p: PeopleProps }) {
  const name = nameOrHelper(i.name);
  if (!i.link)
    return (
      <p className="msg err" role="alert" data-testid="people-no-link">
        {t("people.inv.noLink")}
      </p>
    );
  const copied = p.ui.copied === i.id;
  return (
    <div className="linkbox" data-testid="people-link-box">
      <p className="mut sub">{t("people.inv.send", { name })}</p>
      <div className="linkrow">
        <input className="input mono" type="text" readOnly value={i.link} aria-label={t("people.inv.linkLabel", { name })} onFocus={(e) => e.currentTarget.select()} data-testid="people-link" />
        <button type="button" className="btn" onClick={() => p.onCopy(i.id, i.link!)} data-testid="people-copy-big">
          {copied ? t("people.inv.copied") : t("people.inv.copy")}
        </button>
        <button type="button" className="lk" onClick={() => p.dispatch({ type: "dismiss" })} data-testid="people-link-done">
          {t("people.inv.done")}
        </button>
      </div>
    </div>
  );
}

function InviteRow({ i, p }: { i: ShopInvite; p: PeopleProps }) {
  const name = nameOrHelper(i.name);
  const open = p.ui.made === i.id;
  const waiting = i.state === "pending";
  return (
    <div className="inv" data-testid="people-invite-row" data-invite={i.id} data-state={i.state}>
      <div className="rowl">
        <PersonFace id={i.id} size={40} />
        <span className="grow">
          <span className="nm">{name}</span>
          {inviteLines(i, p.nowMs).map((line, n) => (
            <span key={n} className="mut sub" data-testid="people-invite-line">
              {line}
            </span>
          ))}
        </span>
        <span className={waiting ? "tag" : "tag warn"} data-testid="people-invite-tag">
          {waiting ? t("people.tag.invited") : t("people.tag.expired")}
        </span>
        {waiting && !open && i.link && (
          <button type="button" className="lk" onClick={() => p.onCopy(i.id, i.link!)} aria-label={`${t("people.inv.copy")}: ${name}`} data-testid="people-copy">
            {p.ui.copied === i.id ? t("people.inv.copied") : t("people.inv.copy")}
          </button>
        )}
        {waiting && (
          <button
            type="button"
            className="lk"
            disabled={p.ui.busy || p.ui.ask !== null}
            onClick={() => p.onCancel(i.id)}
            aria-label={`${t("people.inv.cancel")}: ${name}`}
            data-testid="people-cancel-invite"
          >
            {t("people.inv.cancel")}
          </button>
        )}
      </div>
      {waiting && !open && !i.link && (
        <p className="mut sub" data-testid="people-no-link">
          {t("people.inv.noLink")}
        </p>
      )}
      {waiting && open && <LinkBox i={i} p={p} />}
    </div>
  );
}

/** The canvas's form: a name, a LINE ID or an email, and what the invite lets them do. Nothing is made until the owner reviews
 *  and approves the invite approval card. A note says what the kind of account typed needs, because a LINE ID cannot be opened yet. */
function InviteForm({ ask, p }: { ask: { name: string; contact: string; approval?: InviteApproval | null }; p: PeopleProps }) {
  const { ui, dispatch } = p;
  const owner = p.state.kind === "ready" ? p.state.value.owner.identity : undefined;
  const self = isSelfInvite(ask.contact, owner);
  const ready = inviteReady(ask.name, ask.contact, owner);
  const cancel = () => (ask.approval && p.onDeclineInvite ? p.onDeclineInvite() : dispatch({ type: "cancel" }));
  const kind = contactKind(ask.contact);
  const long = nameTooLong(ask.name);
  if (ask.approval) {
    const helperName = ask.name.trim() || t("people.form.aHelper");
    const contactLabel = kind === "line" ? t("people.identity.line", { id: ask.contact.trim() }) : ask.contact.trim();
    return (
      <div className="box invform" role="dialog" aria-labelledby="people-approve-title" onKeyDown={formKeys(cancel)} data-testid="people-invite-approval">
        <h2 id="people-approve-title" className="h2">
          {t("people.approve.title")}
        </h2>
        <div className="ppl-approve-card">
          <div className="ppl-approve-row">
            <span className="ppl-approve-k">{t("people.form.name")}</span>
            <span className="ppl-approve-v">{helperName}</span>
          </div>
          <div className="ppl-approve-row">
            <span className="ppl-approve-k">{t("people.form.contact")}</span>
            <span className="ppl-approve-v">{contactLabel}</span>
          </div>
          <div className="ppl-approve-row">
            <span className="ppl-approve-k">{t("people.approve.workspace")}</span>
            <span className="ppl-approve-v">{p.shop || t("people.thisShop")}</span>
          </div>
        </div>
        <p>{t("people.form.can", { name: helperName })}</p>
        <p className="mut sub">{t("people.approve.linkNote")}</p>
        <div className="chips">
          <button
            type="button"
            className="btn dark"
            disabled={ui.busy}
            onClick={() => (p.onApproveInvite ? p.onApproveInvite() : p.onInvite())}
            data-testid="people-approve-send"
          >
            {ui.busy ? t("people.form.making") : t("people.approve.confirm")}
          </button>
          <button type="button" className="btn ghost" autoFocus disabled={ui.busy} onClick={cancel} data-testid="people-approve-cancel">
            {t("people.form.cancel")}
          </button>
        </div>
      </div>
    );
  }
  return (
    <form
      className="box invform"
      data-testid="people-invite-form"
      onKeyDown={formKeys(cancel)}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !ui.busy) p.onInvite();
      }}
    >
      <h2 className="h2">{t("people.form.title")}</h2>
      <div className="field">
        <label htmlFor="people-name">{t("people.form.name")}</label>
        <input
          id="people-name"
          className="input"
          type="text"
          value={ask.name}
          autoFocus
          autoComplete="off"
          disabled={ui.busy}
          aria-invalid={long || undefined}
          onChange={(e) => dispatch({ type: "name", text: e.target.value })}
          data-testid="people-name"
        />
        <span className="help" data-testid={long ? "people-name-long" : undefined}>
          {long ? t("people.err.name", { max: MAX_HELPER_NAME }) : t("people.form.nameHelp", { max: MAX_HELPER_NAME })}
        </span>
      </div>
      <div className="field">
        <label htmlFor="people-contact">{t("people.form.contact")}</label>
        <input
          id="people-contact"
          className="input"
          type="text"
          value={ask.contact}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          disabled={ui.busy}
          aria-invalid={self || undefined}
          onChange={(e) => dispatch({ type: "contact", text: e.target.value })}
          data-testid="people-contact"
        />
        {self ? (
          <span className="help err" role="alert" data-testid="people-contact-self">
            {t("people.err.self")}
          </span>
        ) : (
          <>
            <span className="help">{t("people.form.contactHelp")}</span>
            {kind && (
              <span className="help note" data-testid="people-contact-note">
                {kind === "line" ? t("people.form.lineNote") : t("people.form.emailNote")}
              </span>
            )}
          </>
        )}
      </div>
      <p>{t("people.form.can", { name: ask.name.trim() || t("people.form.aHelper") })}</p>
      <div className="chips">
        <button type="submit" className="btn dark" disabled={ui.busy || !ready} data-testid="people-make">
          {ui.busy ? t("people.form.making") : t("people.form.make")}
        </button>
        <button type="button" className="btn ghost" disabled={ui.busy} onClick={cancel} data-testid="people-form-cancel">
          {t("people.form.cancel")}
        </button>
      </div>
    </form>
  );
}

/** The owner first, marked "you", then each helper with when they joined, then the invites that wait or ran out. */
function WhoPane({ people, p }: { people: ShopPeople; p: PeopleProps }) {
  const { ui } = p;
  const youName = people.owner.name.trim();
  const line = ownerLine(people);
  const nobodyElse = people.helpers.length === 0 && people.invites.length === 0 && ui.ask?.kind !== "invite";
  return (
    <section className="part" aria-labelledby="people-who" data-testid="people-who">
      <div className="band">
        <h2 id="people-who" className="bh">
          {p.shop ? t("people.who", { shop: p.shop }) : t("people.whoYours")}
        </h2>
        <span data-testid="people-count">{countLine(people)}</span>
      </div>
      {/* The canvas's "Helpers are free, up to 3", kept by the owner on 4 Dec 2026: no price but free is shown or charged. */}
      <p className="hint" data-testid="people-limit">
        {placesFull(people, p.nowMs) ? t("people.limitFull", { max: MAX_HELPERS }) : t("people.limit", { max: MAX_HELPERS })}
      </p>
      <Said ui={ui} at="who" />
      <div className="rowl" data-testid="people-owner">
        <PersonFace id={null} size={40} />
        <span className="grow">
          <span className="nm">{youName ? t("people.you", { name: youName }) : t("people.youOnly")}</span>
          {line && (
            <span className="mut sub" data-testid="people-owner-line">
              {line}
            </span>
          )}
        </span>
        <span className="tag">{t("shops.owner")}</span>
      </div>
      {people.helpers.map((h) => (
        <HelperRow key={h.id} h={h} p={p} />
      ))}
      {people.invites.map((i) => (
        <InviteRow key={i.id} i={i} p={p} />
      ))}
      {nobodyElse && (
        <p className="none" data-testid="people-empty">
          {t("people.noHelpers")}
        </p>
      )}
      {ui.ask?.kind === "invite" && <InviteForm ask={ui.ask} p={p} />}
    </section>
  );
}

// ---- what each role can do ---------------------------------------------------------------------------------------------------------

/** The canvas's table. Only rows that are true of the app as built (people.ts `roleRows` says which and why). */
export function RolesPane() {
  return (
    <section className="part" aria-labelledby="people-roles" data-testid="people-roles">
      <div className="band">
        <h2 id="people-roles" className="bh">
          {t("people.roles.title")}
        </h2>
      </div>
      <table className="roles">
        <thead>
          <tr>
            <th scope="col" className="mut">
              {t("people.roles.what")}
            </th>
            <th scope="col" className="mut">
              {t("shops.owner")}
            </th>
            <th scope="col" className="mut">
              {t("shops.helper")}
            </th>
          </tr>
        </thead>
        <tbody>
          {roleRows().map((r) => (
            <tr key={r.id} data-testid="people-role" data-role={r.id}>
              <th scope="row">{t(r.label)}</th>
              {([r.owner, r.helper] as const).map((can, n) => (
                <td key={n} className={can === "yes" ? "" : "mut"}>
                  {can === "yes" ? (
                    <span className="yes">
                      <Check />
                      <span>{canText(can)}</span>
                    </span>
                  ) : (
                    canText(can)
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint">{t("people.roles.hint")}</p>
      <p className="hint" data-testid="people-roles-allow">
        {t("people.roles.allowHint")}
      </p>
    </section>
  );
}

// ---- while the owner is away -------------------------------------------------------------------------------------------------------

/** One helper covers messages until a day, and the cover ends when the owner says or the day ends. Cover adds no power: money,
 *  public posts and settings still wait for the owner, which the line under the heading says. */
function CoverPane({ people, p }: { people: ShopPeople; p: PeopleProps }) {
  const { ui, dispatch } = p;
  const line = coverLine(people.away, p.nowMs);
  const inForce = people.away?.inForce === true;
  const ready = coverReady(ui.cover.helper, ui.cover.day, p.nowMs) && !ui.busy;
  return (
    <section className="part" aria-labelledby="people-away" data-testid="people-away">
      <div className="band">
        <h2 id="people-away" className="bh">
          {t("people.away.title")}
        </h2>
      </div>
      <Said ui={ui} at="cover" />
      <p className="hint">{t("people.away.note")}</p>
      {line && (
        <div className="rowl" data-testid="people-cover-line">
          <span className="grow">{line}</span>
          {inForce && (
            <button type="button" className="btn" disabled={ui.busy} onClick={p.onEndCover} data-testid="people-cover-end">
              {ui.busy && ui.at === "cover" ? t("people.away.ending") : t("people.away.end")}
            </button>
          )}
        </div>
      )}
      {!inForce && people.helpers.length === 0 && (
        <p className="none" data-testid="people-cover-need">
          {t("people.away.needHelper")}
        </p>
      )}
      {!inForce && people.helpers.length > 0 && (
        <form
          className="coverform"
          data-testid="people-cover-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) p.onCover();
          }}
        >
          <div className="field">
            <label htmlFor="people-cover-helper">{t("people.away.helper")}</label>
            <select id="people-cover-helper" className="input" value={ui.cover.helper} disabled={ui.busy} onChange={(e) => dispatch({ type: "coverHelper", helper: e.target.value })} data-testid="people-cover-helper">
              <option value="">{t("people.away.pick")}</option>
              {people.helpers.map((h) => (
                <option key={h.id} value={h.id}>
                  {nameOrHelper(h.name)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="people-cover-day">{t("people.away.until")}</label>
            <input
              id="people-cover-day"
              className="input"
              type="date"
              min={todayField(p.nowMs)}
              value={ui.cover.day}
              disabled={ui.busy}
              aria-invalid={ui.cover.day !== "" && endOfDay(ui.cover.day) === null ? true : undefined}
              onChange={(e) => dispatch({ type: "coverDay", day: e.target.value })}
              data-testid="people-cover-day"
            />
            <span className="help">{t("people.away.untilHelp")}</span>
          </div>
          <div className="chips">
            <button type="submit" className="btn dark" disabled={!ready} data-testid="people-cover-set">
              {ui.busy && ui.at === "cover" ? t("people.away.setting") : t("people.away.set")}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

// ---- sign-in and safety ------------------------------------------------------------------------------------------------------------

/** The canvas's three rows, as they are true of the app: how everyone signs in (with Apple, which is what the app has; LINE is
 *  parked), that every approval is recorded with who made it, and that each helper's devices are listed in Security, the owner's
 *  page that signs one out (item 237k, SecurityPane.tsx). */
export function SafetyPane() {
  return (
    <section className="part" aria-labelledby="people-safety" data-testid="people-safety">
      <div className="band">
        <h2 id="people-safety" className="bh">
          {t("people.safety.title")}
        </h2>
      </div>
      <p className="row">{t("people.safety.apple")}</p>
      <p className="row">{t("people.safety.log")}</p>
      <p className="row" data-testid="people-safety-devices">
        {t("people.safety.devices")}
      </p>
    </section>
  );
}

// ---- a helper's own usual hours ------------------------------------------------------------------------------------------------------

/** At a shop the person helps at: their own usual hours, which its owner sees as words on this page. The fields show only once the
 *  owner let them (`mayHours`); before that the section says whom to ask. Nothing reads the hours to decide anything. */
function MyHoursPane({ m, shop }: { m: MineProps; shop: string }) {
  const { state } = m;
  const ready = hoursReady(m.from, m.to) && !m.busy;
  return (
    <section className="part" aria-labelledby="people-mine" data-testid="people-mine">
      <div className="band">
        <h2 id="people-mine" className="bh">
          {t("people.mine.title")}
        </h2>
      </div>
      {state.kind === "loading" && <Loading label={t("people.mine.loading")} testId="people-mine-loading" strip={false} />}
      {state.kind === "unavailable" && (
        <p className="msg err" role="status" data-testid="people-mine-unavailable" data-code={state.code}>
          {refusalText(state.code, state.message)}
        </p>
      )}
      {state.kind === "unavailable" && (
        <button type="button" className="btn" onClick={m.onReload} data-testid="people-mine-retry">
          {t("people.retry")}
        </button>
      )}
      {state.kind === "ready" && !state.value.mayHours && (
        <>
          <p className="none" data-testid="people-mine-not-allowed">
            {t("people.mine.notAllowed", { owner: m.owner || t("shops.owner"), shop: shop || t("people.thisShop") })}
          </p>
          <button type="button" className="btn" onClick={m.onReload} data-testid="people-mine-reload">
            {t("people.retry")}
          </button>
        </>
      )}
      {state.kind === "ready" && state.value.mayHours && (
        <form
          className="coverform"
          data-testid="people-mine-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) m.onSave();
          }}
        >
          <p className="hint">{t("people.mine.note", { owner: m.owner || t("shops.owner") })}</p>
          {m.error && (
            <p className="msg err" role="alert" data-testid="people-mine-error">
              {m.error}
            </p>
          )}
          {m.stale && (
            <button type="button" className="btn" onClick={m.onReload} data-testid="people-mine-recheck">
              {t("people.retry")}
            </button>
          )}
          {m.notice && (
            <p className="msg ok" role="status" data-testid="people-mine-notice">
              {m.notice}
            </p>
          )}
          <p className="mut" data-testid="people-mine-now">
            {hoursLine(state.value.hours) ?? t("people.mine.none")}
          </p>
          <div className="field">
            <label htmlFor="people-mine-from">{t("people.mine.from")}</label>
            <input id="people-mine-from" className="input" type="time" value={m.from} disabled={m.busy} onChange={(e) => m.onFrom(e.target.value)} data-testid="people-mine-from" />
          </div>
          <div className="field">
            <label htmlFor="people-mine-to">{t("people.mine.to")}</label>
            <input id="people-mine-to" className="input" type="time" value={m.to} disabled={m.busy} onChange={(e) => m.onTo(e.target.value)} data-testid="people-mine-to" />
          </div>
          <div className="chips">
            <button type="submit" className="btn dark" disabled={!ready || !!m.stale} data-testid="people-mine-save">
              {m.busy ? t("people.mine.saving") : t("people.mine.save")}
            </button>
            {state.value.hours && (
              <button type="button" className="btn ghost" disabled={m.busy || !!m.stale} onClick={m.onClear} data-testid="people-mine-clear">
                {t("people.mine.clear")}
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}

// ---- the page ----------------------------------------------------------------------------------------------------------------------

/** The page with its head: the title, and Invite a helper when the list was read and no form is open. The sections follow in the
 *  canvas's order. A shop the person only helps at says so and shows nothing else, and a list that could not be read says why. */
export function PeopleView({ p }: { p: PeopleProps }) {
  const { state, ui } = p;
  const ready = state.kind === "ready";
  // A person in no shop: nothing here is theirs to manage, and the way to get a shop here is a link code.
  const noShop = !p.only && state.kind === "unavailable" && state.code === "no_shop";
  return (
    <div className="st-page st-wide people" data-arrive="people" data-arrive-rows=".rowl" data-testid="people" aria-busy={(state.kind === "loading" && !p.only) || undefined}>
      <div className="phead">
        <h1 className="ph1">{t("set.people")}</h1>
        {ready && !p.only && ui.ask?.kind !== "invite" && (
          <button
            type="button"
            className="btn dark"
            disabled={ui.busy || ui.ask !== null || placesFull(state.value, p.nowMs)}
            onClick={() => p.dispatch({ type: "openInvite" })}
            data-testid="people-invite"
          >
            {t("people.invite")}
          </button>
        )}
      </div>
      {p.access && <AccessChangedNotice {...p.access} />}
      {p.only && (
        <p className="msg" role="status" data-testid="people-only">
          {p.only}
        </p>
      )}
      {p.only && p.mine && <MyHoursPane m={p.mine} shop={p.shop} />}
      {!p.only && state.kind === "loading" && (
        <Loading label={t("people.loading")} testId="people-loading" strip={false} />
      )}
      {!p.only && state.kind === "unavailable" && (
        <div data-testid="people-unavailable">
          <p className="msg err" role="status" data-code={state.code}>
            {refusalText(state.code, state.message)}
          </p>
          {state.code !== "owner_only" && state.code !== "no_shop" && state.code !== "not_found" && (
            <button type="button" className="btn" onClick={p.onRetry} data-testid="people-retry">
              {t("people.retry")}
            </button>
          )}
        </div>
      )}
      {!p.only && state.kind === "ready" && (
        <>
          <WhoPane people={state.value} p={p} />
          <RolesPane />
          <CoverPane people={state.value} p={p} />
          <SafetyPane />
        </>
      )}
      {/* Linking a shop to the person's account is theirs to ask for at any shop the page shows, and at none: an owner whose shop is
          linked to another sign-in sees no shop at all, and this is how they get one (docs/several-shops.md). */}
      {p.link && (ready || p.only || noShop) && <OwnerCodePane key={p.link.account} more={!noShop} why={noShop && p.link.email} practice={p.link.practice} />}
    </div>
  );
}

// ---- the page's own client of the runtime -------------------------------------------------------------------------------------------

/** Waits for a client that is opening, a moment at most: one the runtime cannot open now (signed out, offline) is asked anyway, and
 *  its refusal says why, as the store's own client says it. */
async function opened(client: RuntimeAdapter): Promise<void> {
  if (client.status === "open") return;
  await Promise.race([client.connect().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 0))]);
}

/** Whether this runtime has the people of a shop: the app's own (Practice) and the API's (Connected), not the loopback bridge of the
 *  Playwright suite, which logs what it is sent and has none. Settings lists People only where it is. */
export const peopleOffered = (): boolean => runtimeKind() !== "websocket";

/** How long "Copied" stays on a button. */
const COPIED_MS = 1400;

/** The page's state and handlers, read when the page is shown and again when the switcher shows another shop. `shop` is the shop the
 *  switcher shows (null while the person is in none) and `row` its entry in their list. Null on a runtime that is not this
 *  computer's own or the API (the loopback bridge of the Playwright suite): a helper's name or LINE ID is never sent there. */
export function usePeople(shop: string | null, row: ShopRow | null, shopName: string, left: readonly ShopLeft[] = []): PeopleProps | null {
  const offered = peopleOffered();
  const client = useRef<RuntimeAdapter | null>(null);
  const viewing = useRef<string | null>(shop);
  viewing.current = shop;
  /** Counts the changes made, so a read that was on its way when one began is not put over what the change left. */
  const changes = useRef(0);
  /** Counts the visits to a shop's page, so a save that was on its way when the person left and came back does not write over this visit. */
  const visits = useRef(0);
  /** Counts the reads of the person's own hours, so an older read that lands after a newer one is dropped. */
  const mineReads = useRef(0);
  /** Counts the edits to the two fields, so a read that lands after the helper typed does not replace what they typed. */
  const mineEdits = useRef(0);
  /** Holds an unsettled invite approval so cancel, workspace switch, or unmount settles it declined cleanly. */
  const openApproval = useRef<{ shop: string; approval: InviteApproval } | null>(null);
  /** Approval id whose owner Approve is currently in flight, so a workspace switch or unmount never races a Decline against it. */
  const approvingApproval = useRef<string | null>(null);
  /** Tracks whether the hook is still mounted so an in-flight approval resolving after unmount is declined before closing. */
  const mounted = useRef(true);
  /** Tracks all active `openInviteApproval` promises across visits so unmount waits briefly to decline them and a slow earlier visit never clears a newer one. */
  const openingApprovals = useRef<Set<Promise<void>>>(new Set());
  /** Synchronous per-visit in-flight guard preventing double-clicks before React commits `ui.busy` without blocking actions after a workspace switch. */
  const inFlightVisit = useRef<number | null>(null);
  const again = useRef<() => void>(() => undefined);
  const againMine = useRef<() => void>(() => undefined);
  const prevAccess = useRef<HelperAccessSnapshot | null>(null);
  const accessTracker = useRef(createNoticeTracker());
  const accessFocusRef = useRef<HTMLDivElement>(null);
  const [accessNotice, setAccessNotice] = useState<AccessTransition | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [state, setState] = useState<Load<ShopPeople>>(LOADING);
  const [ui, dispatch] = useReducer(peopleReduce, PEOPLE_START);
  const only = row && row.role === "helper" ? helperShopWords(row) : null;
  // A helper's own usual hours at the shop they help at (item 237k): read with their helper session, and kept in this page's state.
  const [mine, setMine] = useState<Load<HelperPlace>>(LOADING);
  const [mineForm, setMineForm] = useState<{ from: string; to: string; busy: boolean; error: string | null; notice: string | null; stale: boolean }>({ from: "", to: "", busy: false, error: null, notice: null, stale: false });

  useEffect(() => {
    if (!offered) return;
    mounted.current = true;
    const own = createRuntime();
    client.current = own;
    const opens = openingApprovals.current;
    return () => {
      mounted.current = false;
      client.current = null;
      const pending = openApproval.current;
      openApproval.current = null;
      const shouldDeclinePending = pending !== null && approvingApproval.current !== pending.approval.id;
      const inFlightOpens = [...opens];
      if (!shouldDeclinePending && inFlightOpens.length === 0) {
        own.close();
        return;
      }
      // Wait briefly for any open or in-flight invite approval decline to settle before closing `own`, so runtimes such as
      // MockRuntime record the decline cleanly instead of rejecting after `close()`.
      const finish = async () => {
        if (shouldDeclinePending && pending) {
          await own.request("people.inviteApprovalDecision", { shop: pending.shop, approval: pending.approval, approve: false }).catch(() => undefined);
        }
        if (inFlightOpens.length > 0) {
          await Promise.allSettled(inFlightOpens);
        }
      };
      void Promise.race([finish(), new Promise<void>((resolve) => setTimeout(resolve, 1500))]).finally(() => own.close());
    };
  }, [offered]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  // The page draws again when the next invite that waits runs out, so its place is free again without the owner leaving and coming
  // back (CodeRabbit, 4 Dec 2026). The delay is held under the largest a timer takes.
  // The tick is a dependency so each redraw sets the timer for the expiry after it; without it only the first would ever fire.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (state.kind !== "ready") return;
    const delay = nextExpiryDelay(state.value.invites, Date.now());
    if (delay === null) return;
    const id = setTimeout(() => setTick((n) => n + 1), delay);
    return () => clearTimeout(id);
  }, [state, tick]);
  // The list is read again when the window comes back to the front: a helper may have joined through the link while the owner was
  // away (Mint opens the invite on their phone), and a helper's own access is checked again when returning (#1134).
  const helperOnly = !!only;
  useEffect(() => {
    if (!offered) return;
    const onFocus = () => (helperOnly ? againMine.current() : again.current());
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [offered, shop, helperOnly]);

  const departedOnly = !shop && prevAccess.current ? (left.find((l) => l.id === prevAccess.current!.shop) ?? null) : null;
  const trackedShop = shop ?? departedOnly?.id ?? null;

  // Reset helper access transition state only on workspace switch so role changes or removal of the only workspace are detected.
  useEffect(() => {
    prevAccess.current = null;
    setAccessNotice(null);
  }, [trackedShop]);

  // Record owner snapshots and detect owner -> helper role reductions or removal on the same workspace (#1134).
  useEffect(() => {
    if (!trackedShop) return;
    if (!row) {
      const prev = prevAccess.current;
      if (prev && prev.shop === trackedShop && prev.role !== null) {
        forgetHelperPlace(trackedShop);
        const nextSnap = buildAccessSnapshot({
          shop: trackedShop,
          shopName: shopName || departedOnly?.name || prev.shopName,
          row: null,
          left: departedOnly ?? { id: trackedShop, name: shopName || prev.shopName, owner: prev.owner, why: "removed", at: null },
        });
        const tr = detectAccessTransition(prev, nextSnap);
        const out = recordNotice(accessTracker.current, tr, nextSnap);
        accessTracker.current = out.tracker;
        prevAccess.current = nextSnap;
        if (out.notify) setAccessNotice(out.notify);
      }
      return;
    }
    if (row.role === "owner") {
      const nextSnap = buildAccessSnapshot({ shop: trackedShop, shopName, row });
      prevAccess.current = nextSnap;
      accessTracker.current = recordNotice(accessTracker.current, null, nextSnap).tracker;
      setAccessNotice(null);
      return;
    }
    const prev = prevAccess.current;
    if (prev && prev.shop === trackedShop && prev.role === "owner") {
      const nextSnap = buildAccessSnapshot({ shop: trackedShop, shopName, row });
      const tr = detectAccessTransition(prev, nextSnap);
      const out = recordNotice(accessTracker.current, tr, nextSnap);
      accessTracker.current = out.tracker;
      prevAccess.current = nextSnap;
      if (out.notify) setAccessNotice(out.notify);
    }
  }, [trackedShop, shopName, row?.role, row, departedOnly]);

  // Move focus safely to the committed access-change notice if a revoked form dropped focus.
  useEffect(() => {
    if (!accessNotice) return;
    const target = accessFocusRef.current?.querySelector<HTMLElement>('[data-testid="access-changed-return"]') ?? accessFocusRef.current;
    focusIfLost(target);
  }, [accessNotice]);

  const ask = async <K extends Op>(op: K, params: OpParams<K>): Promise<OpResult<K>> => {
    const own = client.current;
    if (!own) throw { code: "disconnected", message: t("bot.offline") };
    await opened(own);
    return own.request(op, params);
  };

  const applyHelperAccess = (place: HelperPlace | null, removed = false, startedGen?: number) => {
    if (!shop) return;
    if (startedGen !== undefined && startedGen !== draftGen()) return;
    if (removed) forgetHelperPlace(shop);
    else if (place) rememberHelperPlace(place, startedGen);
    const nextSnap = removed
      ? buildAccessSnapshot({
          shop,
          shopName,
          row: null,
          left: { id: shop, name: shopName, owner: row?.owner ?? "", why: "removed", at: null },
        })
      : buildAccessSnapshot({ shop, shopName, row, place });
    const tr = detectAccessTransition(prevAccess.current, nextSnap);
    const out = recordNotice(accessTracker.current, tr, nextSnap);
    accessTracker.current = out.tracker;
    prevAccess.current = nextSnap;
    if (out.notify) {
      setAccessNotice(out.notify);
      if (removed || !nextSnap.mayHours) {
        setMineForm((f) => ({
          ...f,
          from: nextSnap.hours?.from ?? "",
          to: nextSnap.hours?.to ?? "",
          error: null,
        }));
      }
    } else if (!removed && !nextSnap.outsideHours && nextSnap.mayHours) {
      setAccessNotice((cur) => (cur && (cur.kind === "hours_outside" || cur.kind === "hours_grant_revoked") ? null : cur));
    }
  };

  useEffect(() => {
    if (!offered) return;
    if (openApproval.current) {
      const pending = openApproval.current;
      openApproval.current = null;
      if (approvingApproval.current !== pending.approval.id) {
        void ask("people.inviteApprovalDecision", { shop: pending.shop, approval: pending.approval, approve: false }).catch(() => undefined);
      }
    }
    visits.current += 1;
    setState(LOADING);
    dispatch({ type: "reset" });
    setMine(LOADING);
    setMineForm({ from: "", to: "", busy: false, error: null, notice: null, stale: false });
    let live = true;
    // The shop a person only helps at has no list to read: it is its owner's, and the page says so. What is read there is the
    // person's own usual hours, with their own helper session.
    if (only) {
      const startedGen = draftGen();
      void load(() => ask("people.mine", {})).then((r) => {
        if (!live || draftGen() !== startedGen) return;
        setMine(r);
        if (r.kind === "ready") {
          applyHelperAccess(r.value, false, startedGen);
          if (r.value.hours) setMineForm((f) => ({ ...f, from: r.value.hours!.from, to: r.value.hours!.to }));
        } else if (r.kind === "unavailable" && isDepartedCode(r.code)) {
          applyHelperAccess(null, true, startedGen);
        }
      });
      return () => {
        live = false;
      };
    }
    void load(() => ask("people.list", {})).then((r) => live && setState(r));
    return () => {
      live = false;
    };
    // `ask` reads the client from its ref, so it is the same whenever it is called; `only` follows the shop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offered, shop, only === null]);

  if (!offered) return null;

  const calls: PeopleCalls = {
    inviteApproval: (at, name, identity) => ask("people.inviteApproval", { shop: at, name, identity }),
    inviteApprovalDecision: (at, approval, approve) => ask("people.inviteApprovalDecision", { shop: at, approval, approve }),
    invite: (at, name, identity, approval) =>
      ask("people.invite", { shop: at, name, identity, ...(approval !== undefined ? { approval } : {}) }),
    cancelInvite: (at, invite) => ask("people.cancelInvite", { shop: at, invite }),
    remove: (at, helper) => ask("people.remove", { shop: at, helper }),
    setAway: (at, helper, until) => ask("people.setAway", { shop: at, helper, until }),
    clearAway: (at) => ask("people.clearAway", { shop: at }),
    allowHours: (at, helper, allowed) => ask("people.allowHours", { shop: at, helper, allowed }),
    setAccess: (at, helper, access, on) => ask("people.setAccess", { shop: at, helper, access, on }),
  };

  /** Saves (or, with null, clears) the person's own usual hours at the shop they help at, and says how it went beside the fields. */
  const saveHours = async (hours: { from: string; to: string } | null) => {
    if (!shop || mine.kind !== "ready" || mineForm.busy) return;
    const visit = visits.current;
    // A recovery read begun after an earlier failed save can still be on its way: it was asked before these hours were written, so
    // its answer would put the older hours over the ones this save confirms. Taking a turn makes it count as out of date.
    mineReads.current += 1;
    setMineForm((f) => ({ ...f, busy: true, error: null, notice: null, stale: false }));
    try {
      const done = await ask("people.setHours", { shop, hours });
      if (visits.current !== visit) return;
      setMine({ kind: "ready", value: { ...mine.value, hours: done.hours } });
      const owner = row?.owner || t("shops.owner");
      setMineForm((f) => ({
        ...f,
        busy: false,
        from: done.hours?.from ?? "",
        to: done.hours?.to ?? "",
        notice: done.hours ? t("people.mine.saved", { owner, from: done.hours.from, to: done.hours.to }) : t("people.mine.cleared"),
      }));
    } catch (e) {
      if (visits.current !== visit) return;
      const failed = unavailable(e);
      // The owner took the grant away meanwhile: say so where the fields were, as the page now stands.
      if (failed.kind === "unavailable" && failed.code === "owner_only") {
        const updated: HelperPlace = { ...mine.value, mayHours: false, hours: null };
        setMine({ kind: "ready", value: updated });
        applyHelperAccess(updated, false);
      } else if (failed.kind === "unavailable" && isDepartedCode(failed.code)) {
        applyHelperAccess(null, true);
      }
      setMineForm((f) => ({ ...f, busy: false, error: failed.kind === "unavailable" ? refusalText(failed.code, failed.message) : t("people.err.failed") }));
      // A save whose answer was lost may still have been written, so the page reads what is stored and shows that; the error stays.
      if (!(failed.kind === "unavailable" && failed.code === "owner_only")) readMine(visit);
    }
  };

  /** Reads the person's own hours and permission, and keeps only the newest read's answer. A read that did not work leaves what is
   *  shown. A read from an earlier visit to the shop is dropped. */
  const readMine = (visit: number) => {
    const newest = newestOnly(mineReads);
    const edits = mineEdits.current;
    const startedGen = draftGen();
    setMineForm((f) => (f.stale ? { ...f, stale: false } : f));
    void load(() => ask("people.mine", {})).then((r) => {
      if (visits.current !== visit || !newest() || draftGen() !== startedGen) return;
      if (r.kind === "unavailable" && isDepartedCode(r.code)) {
        setMine(r);
        applyHelperAccess(null, true, startedGen);
        return;
      }
      if (r.kind !== "ready" && mine.kind === "ready") {
        // What is shown may be older than what is stored, so the section says so and offers to read again, keeping the ready hours.
        setMineForm((f) => ({ ...f, stale: true }));
        return;
      }
      setMine(r);
      if (r.kind === "ready") {
        applyHelperAccess(r.value, false, startedGen);
        // The stored hours are shown either way, but the fields are replaced only if the helper has not typed since this read began.
        if (r.value.hours && mineEdits.current === edits) setMineForm((f) => ({ ...f, from: r.value.hours!.from, to: r.value.hours!.to }));
      }
    });
  };

  /** Reads the person's own hours and permission again; only a page that had nothing to show goes back to "reading" while it tries. */
  const reloadMine = () => {
    if (!only || mineForm.busy) return;
    if (mine.kind === "unavailable") setMine(LOADING);
    readMine(visits.current);
  };

  /** Reads the list again without blanking it, so the owner sees how things stand after a refusal that says the list moved on. A
   *  read that did not work leaves what is shown, and the refusal's words stay. */
  const refresh = async () => {
    const was = viewing.current;
    const made = changes.current;
    const r = await load(() => ask("people.list", {}));
    // not after the owner switched shops, and not if a change began while this was on its way: its answer is newer
    if (r.kind === "ready" && viewing.current === was && changes.current === made) setState(r);
  };
  again.current = () => {
    if (state.kind === "ready" && !ui.busy && !only) void refresh();
  };
  againMine.current = () => {
    if (only && mine.kind === "ready" && !mineForm.busy) readMine(visits.current);
  };

  const run = async (todo: PeopleDo, at: "who" | "cover") => {
    const visit = visits.current;
    if (state.kind !== "ready" || inFlightVisit.current === visit) return;
    inFlightVisit.current = visit;
    const data = state.value;
    const ownAtStart = client.current;
    changes.current += 1;
    dispatch({ type: "begin", at });
    let openingPromise: Promise<void> | null = null;
    let finishOpening: (() => void) | null = null;
    if (todo.what === "openInviteApproval") {
      openingPromise = new Promise<void>((resolve) => {
        finishOpening = resolve;
      });
      openingApprovals.current.add(openingPromise);
    }
    if (todo.what === "approveInvite") {
      approvingApproval.current = todo.approval.id;
    }
    try {
      const step = await peopleDo(calls, data, todo);
      // The page unmounted, switched shops, or revisited (`A -> B -> A`) while the change was on its way: decline any newly
      // opened invite approval on the client that opened it and never write stale state into the current visit.
      if (!mounted.current || visits.current !== visit || viewing.current !== data.shop) {
        if (step.action.type === "inviteApproval") {
          await ownAtStart?.request("people.inviteApprovalDecision", { shop: data.shop, approval: step.action.approval, approve: false }).catch(() => undefined);
        }
        return;
      }
      if (step.action.type === "inviteApproval") {
        openApproval.current = { shop: data.shop, approval: step.action.approval };
      } else if (
        todo.what === "approveInvite" &&
        (step.action.type === "done" || (step.action.type === "failed" && (step.action.clearApproval || step.action.close)))
      ) {
        // Clear the held approval only once it is settled or discarded so a transient step-2 failure still declines on cancel/unmount.
        openApproval.current = null;
      }
      setState({ kind: "ready", value: step.data });
      dispatch(step.action);
      if (step.reread) void refresh();
    } finally {
      if (todo.what === "approveInvite" && approvingApproval.current === todo.approval.id) {
        approvingApproval.current = null;
      }
      if (openingPromise) {
        openingApprovals.current.delete(openingPromise);
        (finishOpening as (() => void) | null)?.();
      }
      if (inFlightVisit.current === visit) {
        inFlightVisit.current = null;
      }
    }
  };

  return {
    state,
    ui,
    nowMs: Date.now(),
    shop: shopName,
    only,
    dispatch,
    onInvite: () => {
      const open = ui.ask;
      if (ui.busy || open?.kind !== "invite" || !open.name || !open.contact || open.approval) return;
      void run({ what: "openInviteApproval", name: open.name, contact: open.contact }, "who");
    },
    onApproveInvite: () => {
      const open = ui.ask;
      if (ui.busy || open?.kind !== "invite" || !open.approval) return;
      void run({ what: "approveInvite", name: open.name, contact: open.contact, approval: open.approval }, "who");
    },
    onDeclineInvite: () => {
      if (ui.busy) return;
      const open = ui.ask;
      if (open?.kind === "invite" && open.approval && state.kind === "ready") {
        const pending = open.approval;
        openApproval.current = null;
        void calls.inviteApprovalDecision?.(state.value.shop, pending, false).catch(() => undefined);
      }
      dispatch({ type: "cancel" });
    },
    onRemove: () => {
      const open = ui.ask;
      if (!ui.busy && open?.kind === "remove") void run({ what: "remove", helper: open.helper }, "who");
    },
    onCancel: (invite) => {
      if (!ui.busy && ui.ask === null) void run({ what: "cancel", invite }, "who");
    },
    onCopy: (invite, link) => {
      void navigator.clipboard?.writeText(link).then(
        () => {
          dispatch({ type: "copied", invite });
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => dispatch({ type: "uncopy" }), COPIED_MS);
        },
        () => undefined,
      );
    },
    onCover: () => {
      const until = endOfDay(ui.cover.day);
      if (ui.busy || !ui.cover.helper || until === null) return;
      void run({ what: "away", helper: ui.cover.helper, until }, "cover");
    },
    onEndCover: () => {
      if (!ui.busy) void run({ what: "back" }, "cover");
    },
    onAllowHours: (helper, allowed) => {
      if (!ui.busy && ui.ask === null) void run({ what: "allowHours", helper, allowed }, "who");
    },
    mine: only
      ? {
          state: mine,
          owner: row?.owner ?? "",
          ...mineForm,
          onFrom: (from) => {
            mineEdits.current += 1;
            setMineForm((f) => ({ ...f, from }));
          },
          onTo: (to) => {
            mineEdits.current += 1;
            setMineForm((f) => ({ ...f, to }));
          },
          onSave: () => {
            if (hoursReady(mineForm.from, mineForm.to) && !mineForm.stale) void saveHours({ from: mineForm.from, to: mineForm.to });
          },
          onClear: () => {
            if (!mineForm.stale) void saveHours(null);
          },
          onReload: reloadMine,
        }
      : undefined,
    access:
      (only && mineForm.stale) || accessNotice
        ? {
            transition: only && mineForm.stale ? null : accessNotice,
            refreshFailed: Boolean(only && mineForm.stale),
            onRetry: reloadMine,
            onDismiss: () => setAccessNotice(null),
            focusRef: accessFocusRef,
          }
        : undefined,
    onAccess: (helper, access, on) => {
      if (!ui.busy && ui.ask === null) void run({ what: "access", helper, access, on }, "who");
    },
    onRetry: () => {
      setState(LOADING);
      void load(() => ask("people.list", {})).then((r) => viewing.current === shop && setState(r));
    },
  };
}

/** Settings › People: the hook and the view together, for the shop the switcher shows. Nothing on a runtime that is not offered one. */
export function PeoplePage() {
  const s = useStore();
  const row = s.shops.list.find((r) => r.id === s.shops.current) ?? null;
  const p = usePeople(s.shops.current, row, viewedShopName(s), s.shops.left);
  // Restore keyboard focus to Invite (or the next enabled control) when closing the invite form or approval card.
  useFocusBack(p?.ui.ask?.kind === "invite", () =>
    document.querySelector<HTMLElement>(
      '[data-testid="people-invite"]:not(:disabled), [data-testid="people-copy-big"]:not(:disabled), [data-testid="people-invite"]',
    ),
  );
  // How the person signed in, for the link code's words: only Connected has a sign-in (Practice has none).
  const started = startedRuntime();
  const signIn = useSignIn(started.mode === "connected" && runtimeKind(started) === "http" ? started.origin : null);
  const access = p?.access
    ? {
        ...p.access,
        returnLabel: p.access.transition?.kind === "removed" ? t("people.access.returnHome") : t("people.access.returnNeeds"),
        onReturn: () => {
          s.closeSettings();
          s.openPage(p.access?.transition?.kind === "removed" ? "home" : "needs");
        },
      }
    : undefined;
  return p ? <PeopleView p={{ ...p, ...(access ? { access } : {}), link: linkOf(signIn, runtimeKind(started) === "mock") }} /> : null;
}
