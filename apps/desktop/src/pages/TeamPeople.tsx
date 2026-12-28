// People, under the members on My team (item 327; the redesign's team flow: "Invite a person to help", "A helper's powers and
// hours"): the owner, the people who help, and the invites that wait, each with what they may see. It is Settings › People's
// own list, read the same way and changed through the same rules (`usePeople`, people.ts, @manut/people-rules), drawn as the
// redesign has it: the kit's switches, which save at once with a ring while they do, and an invite as a dialog over the page.
//
// What the redesign draws and the runtime cannot do yet is drawn unavailable, with its reason, and the sentence of the flow that
// asks for it is in docs/decisions/327-redesign-team.md and docs/decisions/327b-my-team-rest.md:
// - Hours: days, from and to. No runtime enforces a helper's hours, so the chips and fields are drawn and cannot be changed, and
//   the row says that nothing limits when a helper can act.
// - Pause everyone, as a power a helper may be given: none is offered to a helper, so the switch is off and says why.
// Creating an invite now goes through an owner approval card (@manut/approval-core) before minting the one-time link (Manut AI
// still sends nothing itself), and each helper row shows when they were last here when their runtime reports a live session.
// Payments and deletes can never be given to a helper (@manut/people-rules), and the row says so.
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Banner, Button, Chip, Field, Skeleton, Switch } from "@manut/ui-kit";
import { locale, t } from "../i18n";
import { MAX_HELPER_NAME, MAX_HELPERS, type HelperAccess, type InviteApproval, type ShopHelper, type ShopInvite } from "../runtime/people";
import { useStore, viewedShopName } from "../state/store";
import { useDialogFocus } from "../ui/ConfirmDialog";
import { PersonFace } from "../ui";
import { Icon } from "../ui/icons";
import { contactKind, helperLines, inviteLines, invitePending, inviteReady, isSelfInvite, nameOrHelper, nameTooLong, placesFull, refusalText, whenText } from "./people";
import { formKeys } from "./formKeys";
import { useFocusBack } from "./focusBack";
import { LinkBox, Said, usePeople, type PeopleProps } from "./PeoplePane";
import "./teamU5.css";

/** How long "Saved" stays beside a switch. */
const SAVED_MS = 2000;

/** The days of a week, Monday first, as the person's language writes them: short on the chip, in full for a screen reader. */
function weekdays(): { short: string; long: string }[] {
  // a Monday: 7 December 2026
  const day = (i: number, weekday: "short" | "long") => new Intl.DateTimeFormat(locale(), { weekday }).format(new Date(2026, 11, 7 + i));
  return Array.from({ length: 7 }, (_, i) => ({ short: day(i, "short"), long: day(i, "long") }));
}

/** What only a helper's hours can say: drawn as the flow has it, none can be set, and it says what that means. */
function Hours({ name, id }: { name: string; id: string }) {
  const days = weekdays();
  return (
    <div className="ppl-hours" role="group" aria-labelledby={`${id}-hours`} data-testid="team-people-hours">
      <span id={`${id}-hours`} className="ppl-h">
        {t("team.people.hours")}
      </span>
      <div className="ppl-days" role="group" aria-label={t("team.people.days")}>
        {days.map((d) => (
          <Chip key={d.long} on={false} disabled onClick={() => {}}>
            <span aria-hidden="true">{d.short}</span>
            <span className="vh">{d.long}</span>
          </Chip>
        ))}
      </div>
      <label className="ppl-time">
        <span>{t("team.people.from")}</span>
        <input type="time" disabled aria-describedby={`${id}-hours-why`} />
      </label>
      <label className="ppl-time">
        <span>{t("team.people.to")}</span>
        <input type="time" disabled aria-describedby={`${id}-hours-why`} />
      </label>
      <p id={`${id}-hours-why`} className="ppl-why" data-testid="team-people-hours-why">
        {t("team.people.hoursWhy", { name })}
      </p>
    </div>
  );
}

/** A helper: their face, name and since when, what they may see as switches that save at once, the hours that cannot be set yet,
 *  and Remove, whose question names them and holds the focus on the safe answer. */
function HelperItem({ h, p, online }: { h: ShopHelper; p: PeopleProps; online: boolean }) {
  const id = useId();
  const name = nameOrHelper(h.name);
  const [since, account] = helperLines(h, p.nowMs);
  const removing = p.ui.ask?.kind === "remove" && p.ui.ask.helper === h.id;
  const cancel = () => p.dispatch({ type: "cancel" });
  // Keep (or Esc) puts the keyboard back on this row's Remove; a removal that went through leaves the row, and nothing is moved.
  useFocusBack(removing, () => document.querySelector<HTMLElement>(`[data-helper="${h.id}"] [data-testid="team-people-remove"]`));
  const locked = p.ui.busy || p.ui.ask !== null;
  // Which switch is saving (a ring beside it) and which just did ("Saved" for two seconds). The switch itself shows what the
  // runtime answered, never what was asked for, so a change that fails slides back and says why in the list's own words.
  const [saving, setSaving] = useState<HelperAccess | null>(null);
  const [saved, setSaved] = useState<HelperAccess | null>(null);
  useEffect(() => {
    if (p.ui.busy || !saving) return;
    setSaving(null);
    if (!p.ui.error) setSaved(saving);
  }, [p.ui.busy, p.ui.error, saving]);
  // "Saved" goes by itself, on a timer of its own: one that shared the effect above would be cleared the moment `saving` is put away,
  // and the word would never leave.
  useEffect(() => {
    if (!saved) return;
    const done = setTimeout(() => setSaved(null), SAVED_MS);
    return () => clearTimeout(done);
  }, [saved]);
  const flip = (access: HelperAccess, on: boolean) => {
    setSaving(access);
    setSaved(null);
    p.onAccess(h.id, access, on);
  };
  const sees: { key: HelperAccess; label: string; aria: string }[] = [
    { key: "sales", label: t("people.role.sales"), aria: t("people.sees.salesAria", { name }) },
    { key: "chats", label: t("people.role.chats"), aria: t("people.sees.chatsAria", { name }) },
  ];
  const away = p.state.kind === "ready" ? p.state.value.away : null;
  return (
    <li className="ppl-row" data-testid="team-people-helper" data-helper={h.id}>
      <div className="ppl-main">
        <PersonFace id={h.id} size={40} />
        <span className="ppl-who">
          <span className="ppl-name">{name}</span>
          <span className="ppl-sub" data-testid="team-people-since">
            {since}
          </span>
          <span className="ppl-sub">{account}</span>
          {h.lastSeenAt != null && (
            <span className="ppl-sub" data-testid="team-people-last-here">
              {t("team.people.lastHere", { when: whenText(h.lastSeenAt, p.nowMs) })}
            </span>
          )}
        </span>
        <span className="ppl-tags">
          <span className="ppl-tag">{t("shops.helper")}</span>
          {away?.helperId === h.id && away.inForce && <span className="ppl-tag" data-testid="team-people-covering">{t("people.covering")}</span>}
        </span>
        <Button kind="quiet" disabled={locked} why={!online ? t("team.why.offline") : undefined} aria-label={`${t("people.remove")}: ${name}`} aria-haspopup="dialog" onClick={() => p.dispatch({ type: "askRemove", helper: h.id })} testId="team-people-remove">
          {t("people.remove")}
        </Button>
      </div>
      {removing ? (
        <div className="dialog" role="dialog" aria-labelledby={`${id}-rm`} onKeyDown={formKeys(cancel)} data-testid="team-people-remove-question" data-helper={h.id}>
          <h3 id={`${id}-rm`}>{t("people.removeTitle", { name })}</h3>
          <p>{t("people.removeEffect", { name, shop: p.shop || t("people.thisShop") })}</p>
          <p className="mut">{t("people.removeKept", { name })}</p>
          {/* The question stays open if the connection goes while it is read, but a removal is a change and waits for the connection, as
              every other change on this section does: the reason is said, and the person can still keep (CodeRabbit, 5 Dec 2026). */}
          {!online && (
            <p id={`${id}-rm-off`} className="ppl-why" data-testid="team-people-remove-offline">
              {t("team.why.offline")}
            </p>
          )}
          <div className="chips">
            <button type="button" className="btn danger solid" disabled={p.ui.busy || !online} aria-describedby={!online ? `${id}-rm-off` : undefined} onClick={p.onRemove} data-testid="team-people-remove-yes">
              {t("people.removeYes", { name })}
            </button>
            <button type="button" className="btn" autoFocus disabled={p.ui.busy} onClick={cancel} data-testid="team-people-remove-keep">
              {t("people.removeNo", { name })}
            </button>
          </div>
        </div>
      ) : (
        <>
          <ul className="ppl-powers" aria-label={t("people.sees.title", { name })} data-testid="team-people-powers">
            {sees.map((s) => (
              <li key={s.key} className="ppl-power">
                <span className="ppl-cap">{s.label}</span>
                {saved === s.key && (
                  <span className="ppl-saved" aria-hidden="true" data-testid={`team-people-saved-${s.key}`}>
                    {t("team.people.saved")}
                  </span>
                )}
                <Switch on={h.sees[s.key]} onChange={(on) => flip(s.key, on)} label={s.aria} hideLabel busy={saving === s.key} disabled={locked && saving !== s.key} {...(!online ? { why: t("team.why.offline") } : {})} testId={`team-people-sees-${s.key}`} />
              </li>
            ))}
            <li className="ppl-power">
              <span className="ppl-cap">{t("team.people.pause")}</span>
              <Switch on={false} onChange={() => {}} label={t("team.people.pause")} hideLabel why={t("team.people.pauseWhy")} testId="team-people-pause" />
            </li>
          </ul>
          <p className="ppl-why" data-testid="team-people-never">
            {t("team.people.never")}
          </p>
          <Hours name={name} id={id} />
        </>
      )}
    </li>
  );
}

/** An invite that waits or ran out: its name, since when and until, the link to copy and send (Manut AI sends nothing), and
 *  Cancel invite. */
function InviteItem({ i: stored, p, online }: { i: ShopInvite; p: PeopleProps; online: boolean }) {
  // An invite stored as pending whose time has passed while the page stayed open is the expired one it has become: it says so, and its
  // Copy link and Cancel invite go, until the list is read again (CodeRabbit, 5 Dec 2026).
  const waiting = invitePending(stored, p.nowMs);
  const i: ShopInvite = waiting ? stored : { ...stored, state: "expired" };
  const name = nameOrHelper(i.name);
  const open = p.ui.made === i.id;
  return (
    <li className="ppl-row" data-testid="team-people-invite" data-invite={i.id} data-state={waiting ? "pending" : "expired"}>
      <div className="ppl-main">
        <PersonFace id={i.id} size={40} />
        <span className="ppl-who">
          <span className="ppl-name">{name}</span>
          {inviteLines(i, p.nowMs).map((line, n) => (
            <span key={n} className="ppl-sub" data-testid="team-people-invite-line">
              {line}
            </span>
          ))}
        </span>
        <span className="ppl-tags">
          <span className="ppl-tag" data-testid="team-people-invite-tag">
            {waiting ? t("people.tag.invited") : t("people.tag.expired")}
          </span>
        </span>
        {waiting && !open && i.link && (
          <Button kind="quiet" aria-label={`${t("people.inv.copy")}: ${name}`} onClick={() => p.onCopy(i.id, i.link!)} testId="team-people-copy">
            {p.ui.copied === i.id ? t("people.inv.copied") : t("people.inv.copy")}
          </Button>
        )}
        {waiting && (
          <Button kind="quiet" disabled={p.ui.busy || p.ui.ask !== null} why={!online ? t("team.why.offline") : undefined} aria-label={`${t("people.inv.cancel")}: ${name}`} onClick={() => p.onCancel(i.id)} testId="team-people-cancel-invite">
            {t("people.inv.cancel")}
          </Button>
        )}
      </div>
      {waiting && !open && !i.link && (
        <p className="ppl-sub" data-testid="team-people-no-link">
          {t("people.inv.noLink")}
        </p>
      )}
      {waiting && open && <LinkBox i={i} p={p} />}
    </li>
  );
}

/** The invite, as a dialog over the page. */
function InviteDialog(props: { ask: { name: string; contact: string; approval?: InviteApproval | null }; p: PeopleProps; online: boolean }) {
  return createPortal(<InviteCard {...props} />, document.body);
}

/** The invite's card, drawn where it is put (InviteDialog puts it over the app; a test draws it on its own): a name, a LINE ID or an
 *  email, and what the invite lets them do. Submitting opens the live owner approval card, where Cancel starts focused and approving
 *  settles the approval once before creating the one-time invite link. */
export function InviteCard({ ask, p, online }: { ask: { name: string; contact: string; approval?: InviteApproval | null }; p: PeopleProps; online: boolean }) {
  const id = useId();
  const box = useRef<HTMLFormElement>(null);
  // Distinct focus refs for the form step and the approval step so `useDialogFocus` moves focus to the safe Cancel button when
  // transitioning into the approval card rather than letting focus drop to document.body.
  const firstForm = useRef<HTMLElement | null>(null);
  const firstApprove = useRef<HTMLElement | null>(null);
  const { ui, dispatch } = p;
  const approving = !!ask.approval;
  const cancel = () => {
    if (ui.busy) return;
    if (approving && p.onDeclineInvite) p.onDeclineInvite();
    else dispatch({ type: "cancel" });
  };
  useDialogFocus(box, approving ? firstApprove : firstForm, cancel);
  // The owner's own account, when the runtime knows it (`ShopPeople.owner.identity`), so the field can say "You can't invite yourself"
  // (item 359). While the list is loading or failed it is unknown, and the field then says nothing: the runtime's own refusal
  // (`is_owner`, worded by `refusalText`) still stands when the invite is sent.
  const owner = p.state.kind === "ready" ? (p.state.value.owner.identity ?? null) : null;
  const self = isSelfInvite(ask.contact, owner);
  const ready = inviteReady(ask.name, ask.contact, owner);
  const kind = contactKind(ask.contact);
  const long = nameTooLong(ask.name);
  // A malformed address is told as the person leaves the field, never while they type (the kit's Field); the name is checked at
  // once, and so is the owner's own account, which can only be said once it is typed in full and is then always true.
  const badContact = ask.contact.trim() !== "" && !inviteReady("x", ask.contact);
  const helperName = ask.name.trim() || t("people.form.aHelper");
  const contactLabel = kind === "line" ? t("people.identity.line", { id: ask.contact.trim() }) : ask.contact.trim();

  if (approving) {
    return (
      <div className="upd-veil" data-testid="team-people-veil" onMouseDown={(e) => e.target === e.currentTarget && cancel()}>
        <form
          ref={box}
          className="upd-dlg am u5-invite"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${id}-at`}
          aria-busy={ui.busy || undefined}
          data-testid="team-people-invite-approval"
          onSubmit={(e) => {
            e.preventDefault();
            if (!online || ui.busy) return;
            if (p.onApproveInvite) p.onApproveInvite();
            else p.onInvite();
          }}
          onKeyDown={formKeys()}
        >
          <h2 id={`${id}-at`} className="upd-dlg-t">
            {t("people.approve.title")}
          </h2>
          <div className="am-body">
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
            <p className="am-why">{t("people.approve.linkNote")}</p>
            <Said ui={ui} at="who" />
          </div>
          <div className="upd-dlg-f am-foot">
            <span ref={(el) => void (firstApprove.current = el?.querySelector("button") ?? null)}>
              <Button kind="quiet" disabled={ui.busy} onClick={cancel} testId="team-people-approve-cancel">
                {t("people.form.cancel")}
              </Button>
            </span>
            <Button
              kind="primary"
              type="submit"
              busy={ui.busy}
              busyLabel={t("people.form.making")}
              why={!online ? t("team.why.offline") : undefined}
              testId="team-people-approve-send"
            >
              {t("people.approve.confirm")}
            </Button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="upd-veil" data-testid="team-people-veil" onMouseDown={(e) => e.target === e.currentTarget && cancel()}>
      <form
        ref={box}
        className="upd-dlg am u5-invite"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        aria-busy={ui.busy || undefined}
        data-testid="team-people-invite-form"
        onSubmit={(e) => {
          e.preventDefault();
          // Enter in a field submits too, so the held button is not the only guard: an invite is a change and waits for the connection
          // (CodeRabbit, 5 Dec 2026).
          if (ready && online && !ui.busy) p.onInvite();
        }}
        onKeyDown={formKeys()}
      >
        <h2 id={`${id}-t`} className="upd-dlg-t">
          {t("people.form.title")}
        </h2>
        <div className="am-body">
          <div ref={(el) => void (firstForm.current = el?.querySelector("input") ?? null)}>
            <Field
              label={t("people.form.name")}
              value={ask.name}
              onChange={(text) => dispatch({ type: "name", text })}
              help={t("people.form.nameHelp", { max: MAX_HELPER_NAME })}
              {...(long ? { error: t("people.err.name", { max: MAX_HELPER_NAME }), showError: true } : {})}
              disabled={ui.busy}
              autoComplete="off"
              testId="team-people-name"
            />
          </div>
          <Field
            label={t("people.form.contact")}
            value={ask.contact}
            onChange={(text) => dispatch({ type: "contact", text })}
            help={t("people.form.contactHelp")}
            {...(self ? { error: t("people.err.self"), showError: true } : badContact ? { error: t("people.err.identity") } : {})}
            disabled={ui.busy}
            autoComplete="off"
            testId="team-people-contact"
          />
          {kind && (
            <p className="ppl-why" data-testid="team-people-contact-note">
              {kind === "line" ? t("people.form.lineNote") : t("people.form.emailNote")}
            </p>
          )}
          <div className="u5-invite-safety">
            <Icon name="shield-check" />
            <p>{t("people.form.can", { name: ask.name.trim() || t("people.form.aHelper") })}</p>
          </div>
          <Said ui={ui} at="who" />
        </div>
        <div className="upd-dlg-f am-foot">
          <Button kind="quiet" disabled={ui.busy} onClick={cancel} testId="team-people-form-cancel">
            {t("people.form.cancel")}
          </Button>
          <Button kind="primary" type="submit" busy={ui.busy} busyLabel={t("people.form.making")} why={!online ? t("team.why.offline") : ready ? undefined : self ? t("people.err.self") : t("people.err.invite")} testId="team-people-make">
            {t("people.form.make")}
          </Button>
        </div>
      </form>
    </div>
  );
}

/** The section, drawn from what `usePeople` reads: loading, refused (with Try again), or the list. */
export function PeopleSection({ p, online }: { p: PeopleProps; online: boolean }) {
  const { state, ui } = p;
  const people = state.kind === "ready" ? state.value : null;
  const full = people ? placesFull(people, p.nowMs) : false;
  const why = !online ? t("team.why.offline") : full ? t("people.limitFull", { max: MAX_HELPERS }) : undefined;
  const alone = !!people && people.helpers.length === 0 && people.invites.length === 0 && ui.ask?.kind !== "invite";
  return (
    <section className="ppl u5-ppl" aria-labelledby="team-people-title" aria-busy={state.kind === "loading" || undefined} data-testid="team-people">
      <header className="ppl-head">
        <h2 id="team-people-title" className="ppl-title">
          {t("team.people")}
        </h2>
        {people && (
          <Button kind="secondary" disabled={ui.busy || ui.ask !== null} why={why} onClick={() => p.dispatch({ type: "openInvite" })} testId="team-people-invite-open">
            {t("people.invite")}
          </Button>
        )}
      </header>
      {state.kind === "loading" && <Skeleton lines={["100%", "100%"]} label={t("people.loading")} testId="team-people-loading" />}
      {state.kind === "unavailable" && (
        <Banner
          tone="bad"
          testId="team-people-unavailable"
          action={
            state.code !== "owner_only" && state.code !== "no_shop" && state.code !== "not_found" ? (
              <Button kind="secondary" onClick={p.onRetry} testId="team-people-retry">
                {t("people.retry")}
              </Button>
            ) : undefined
          }
        >
          <span data-code={state.code}>{refusalText(state.code, state.message)}</span>
        </Banner>
      )}
      {people && (
        <>
          {ui.ask?.kind !== "invite" && <Said ui={ui} at="who" />}
          <ul className="ppl-list" data-testid="team-people-list">
            <li className="ppl-row" data-testid="team-people-owner">
              <div className="ppl-main">
                <PersonFace id={null} size={40} />
                <span className="ppl-who">
                  <span className="ppl-name">{people.owner.name.trim() ? t("people.you", { name: people.owner.name.trim() }) : t("people.youOnly")}</span>
                </span>
                <span className="ppl-tags">
                  <span className="ppl-tag">{t("shops.owner")}</span>
                </span>
              </div>
            </li>
            {people.helpers.map((h) => (
              <HelperItem key={h.id} h={h} p={p} online={online} />
            ))}
            {people.invites.map((i) => (
              <InviteItem key={i.id} i={i} p={p} online={online} />
            ))}
          </ul>
          {alone && (
            <p className="ppl-empty" data-testid="team-people-empty">
              {t("team.people.empty")}
            </p>
          )}
          {ui.ask?.kind === "invite" && <InviteDialog ask={ui.ask} p={p} online={online} />}
        </>
      )}
    </section>
  );
}

/** My team's People section for the shop the switcher shows. Nothing on a runtime that has no people of a shop (the loopback bridge
 *  of the Playwright suite): a helper's name or LINE ID is never sent there. */
export function TeamPeople() {
  const s = useStore();
  const row = s.shops.list.find((r) => r.id === s.shops.current) ?? null;
  const p = usePeople(s.shops.current, row, viewedShopName(s));
  return p && !p.only ? <PeopleSection p={p} online={s.conn === "open"} /> : null;
}
