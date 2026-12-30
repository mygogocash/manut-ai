// Add a member (item 327; the redesign's team flow, "Add a member"): a dialog of up to three steps over the page. Pick a ready role;
// name it and see what it may do; and, for a role that works through a sign-in, connect one or leave that for later. Closing the
// dialog at any step asks nothing and keeps nothing, and a member is only added by the last step's button.
//
// What the runtime does is narrower than what the flow draws, and the dialog draws the rest unavailable with its reason instead
// of leaving it out: the connected runtime adds a member from a ready template by the template's own name, and a member's powers
// are the one roster in @manut/member-grants, not a setting the dialog could keep. So the name is editable only where the runtime
// renames (and is shown as it is otherwise), each power shows what the member does today with the answers a person could give
// drawn but not chosen, and Start from scratch is last, unavailable. The rules of all of it are addMemberRules.ts's.
//
// The dialog keeps the keyboard inside (ui/ConfirmDialog.tsx `useDialogFocus`: Esc closes, Tab goes round, the focus starts on
// the step's first control and comes back to what opened the dialog). While a member is being added it cannot be closed.
import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Field } from "@manut/ui-kit";
import { t } from "../i18n";
import { composing } from "../lib/ime";
import type { TeamState } from "../runtime/mission";
import { getStore, useStore } from "../state/store";
import { AddRaced, AddSuperseded, AddUnsure } from "../state/teamAdd";
import { useDialogFocus } from "../ui/ConfirmDialog";
import { Avatar } from "../ui";
import { Icon } from "../ui/icons";
import { addFailureText, addsAt, addTeamMember, afterAdd, finalName, focusStart, heldRole, makeAddId, MAX_MEMBER_NAME, nameProblem, needsSignIn, otherMemberNames, powerRows, stepsFor, typedName, type AddMemberOffer, type AddRole, type AddStep } from "./addMemberRules";
import "./teamU5.css";
export { addMemberOffer, type AddMemberOffer } from "./addMemberRules";

export interface AddMemberProps {
  /** the roles on offer and why Add cannot be pressed (addMemberRules.ts `addMemberOffer`) */
  offer: AddMemberOffer;
  /** a role to start on, from a suggestion on the page: the dialog opens on its second step */
  first: string | null;
  onClose: () => void;
  /** the team as the runtime has it the moment the member is on it, before a rename that may follow (addMemberRules.ts `addTeamMember`) */
  onTeam?: (team: TeamState) => void;
  /** the member was added: its template name and the name it goes by, and whether its sign-in was left for later */
  onAdded: (name: string, displayName: string, later: boolean) => void;
  /** when provided, unlocks Start from scratch to open Character Studio instead of the disabled fallback */
  onStartFromScratch?: () => void;
  /** when provided, lets the owner shape a new custom member directly from their typed sentence (item 386b) */
  onCreateFromSentence?: (sentence: string) => void;
}

/** The dialog over the app. */
export function AddMember(props: AddMemberProps) {
  return createPortal(<AddMemberCard {...props} />, document.body);
}

/** What a failed add says: the runtime's own words when it gave any. */
const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : typeof (e as { message?: unknown })?.message === "string" ? String((e as { message: string }).message) : "");

/** Keyword hints for matching a user's one-sentence request to a ready role (U5 AddMember, item 386b). Never adds silently:
 *  it only highlights the closest ready role so the owner reviews Step 2 (name & powers) and Step 3 before adding. */
const ROLE_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  nam: ["customer", "customers", "reply", "replies", "chat", "line", "message", "sales", "order", "ตอบ", "ลูกค้า", "แชต", "ออเดอร์"],
  pim: ["post", "posts", "caption", "social", "content", "photo", "facebook", "ig", "โพสต์", "คอนเทนต์", "แคปชัน", "ภาพ"],
  ton: ["book", "books", "invoice", "invoices", "receipt", "receipts", "refund", "account", "accounting", "sales", "money", "บัญชี", "ใบเสร็จ", "ยอดขาย", "คืนเงิน", "ตัวเลข"],
  kit: ["code", "web", "website", "site", "form", "page", "engineer", "dev", "build", "เว็บ", "โค้ด", "ฟอร์ม", "ระบบ"],
  nok: ["research", "summary", "summarize", "compare", "price", "supplier", "หาข้อมูล", "สรุป", "เทียบราคา"],
};

/** Finds the best matching ready role for a user's sentence, or null when the sentence is empty or matches nothing. */
export function matchRoleSentence(sentence: string, roles: readonly AddRole[]): AddRole | null {
  const clean = sentence.trim().toLocaleLowerCase();
  if (!clean || roles.length === 0) return null;
  let best: { role: AddRole; score: number } | null = null;
  for (const r of roles) {
    let score = 0;
    const hay = `${r.name} ${r.displayName} ${r.role}`.toLocaleLowerCase();
    for (const token of clean.split(/[\s,./]+/).filter((w) => w.length >= 2)) {
      if (hay.includes(token)) score += 2;
    }
    for (const kw of ROLE_KEYWORDS[r.name] ?? []) {
      if (clean.includes(kw)) score += 3;
    }
    if (score > 0 && (!best || score > best.score)) best = { role: r, score };
  }
  return best?.role ?? null;
}

/** One ready role as a tile: its face, its name and what it does in one line. A press picks the role and goes on to its next step, so the
 *  tile is a plain button and not a radio, which would promise arrow keys and a choice set without moving on; the role picked before, when
 *  the person comes Back, is the one marked current (CodeRabbit, 5 Dec 2026). */
function RoleTile({
  role,
  on,
  matched,
  onPick,
  first,
}: {
  role: AddRole;
  on: boolean;
  matched: boolean;
  onPick: () => void;
  first: ((el: HTMLButtonElement | null) => void) | undefined;
}) {
  return (
    <button
      type="button"
      aria-current={on || undefined}
      className={`am-role${matched ? " u5-role-match" : ""}`}
      ref={first}
      onClick={onPick}
      data-testid={`addm-role-${role.name}`}
      data-matched={matched ? "true" : undefined}
    >
      <Avatar bot={role.name} size={40} />
      <span className="u5-role-copy">
        <span className="am-role-n">{role.displayName}</span>
        <span className="am-role-l">{role.role}</span>
        {matched && (
          <span className="u5-match-tag" data-testid="addm-sentence-match">
            {t("team.add.sentenceMatch")}
          </span>
        )}
      </span>
    </button>
  );
}

/** The dialog itself, drawn where it is put (AddMember puts it over the app; a test draws it on its own). */
export function AddMemberCard({ offer, first, onClose, onTeam, onAdded, onStartFromScratch, onCreateFromSentence }: AddMemberProps) {
  const s = useStore();
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  // The role picked is kept whole, not by its name alone: a read of the team while the dialog is open can take it off the offer, and
  // the steps after the first go on drawing it and say why it cannot be added (addMemberRules.ts `heldRole`).
  const [picked, setPicked] = useState<AddRole | null>(() => (first ? (offer.roles.find((r) => r.name === first) ?? null) : null));
  const role = picked?.name ?? null;
  const [step, setStep] = useState<AddStep>(role ? "name" : "role");
  const [sentence, setSentence] = useState("");
  const { role: chosen, gone } = heldRole(picked, offer.roles);
  const matchedRole = step === "role" ? matchRoleSentence(sentence, offer.roles) : null;
  const [name, setName] = useState(chosen?.displayName ?? "");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ text: string; why: string } | null>(null);
  // Set when another device added this role first (`AddRaced`), so the dialog keeps that device's name and blocks a blind retry.
  const [raced, setRaced] = useState<string | null>(null);
  // Set when our lost-reply add committed and was later removed (`AddSuperseded`), ending retries for that rejected addId
  // until the owner explicitly starts a new attempt.
  const [superseded, setSuperseded] = useState<string | null>(null);
  // Set when an attempt ended unsure (`AddUnsure`), so a background refresh removing the role or filling `memberLimit` still allows
  // confirming with the same `addId` (telling our own lost-reply add from another device's race).
  const [unsureRole, setUnsureRole] = useState<string | null>(null);
  // One idempotency id per role attempt, reused on retries of the same role so a lost-reply retry is recognised as our own add
  // (safe to apply our custom name) instead of another device's add (never overwrite its custom name).
  const attemptRef = useRef<{ role: string; id: string } | null>(role ? { role, id: makeAddId() } : null);
  // Set at once, where `busy` waits for the next draw: a second press before it is never a second member.
  const adding = useRef(false);

  // Where the focus starts at each step: the first role, the name (or Add, where the name is the runtime's), or the first answer. Each
  // step has a target of its own, since `useDialogFocus` moves the focus when the target it is given is another one: two steps that
  // shared one would leave the focus on the page body when the button that was pressed went with its step, as it does where the name
  // is the runtime's and Next is followed by Connect (addMemberRules.ts `focusStart` is the rule, and is tested for both) (CodeRabbit,
  // 5 Dec 2026).
  const roleFocus = useRef<HTMLElement | null>(null);
  const nameFocus = useRef<HTMLElement | null>(null);
  const primaryFocus = useRef<HTMLElement | null>(null);
  const connectFocus = useRef<HTMLElement | null>(null);
  const startFocus = { role: roleFocus, name: nameFocus, next: primaryFocus, connect: connectFocus }[focusStart(step, offer.renames)];
  const close = () => {
    if (!busy) onClose();
  };
  useDialogFocus(box, startFocus, close);

  const racedText = raced && chosen && raced === chosen.name ? t("addm.raced", { name: chosen.displayName }) : null;
  const supersededText = superseded && chosen && superseded === chosen.name ? t("addm.superseded", { name: chosen.displayName }) : null;
  const goneText = gone && chosen ? t("addm.gone", { name: chosen.displayName }) : null;
  const retryingUnsure =
    step !== "role" &&
    !!chosen &&
    unsureRole === chosen.name &&
    attemptRef.current?.role === chosen.name &&
    !racedText &&
    !supersededText;
  // A role no longer offered is on the team under its own name, so normally its name is not checked against the team. During an
  // uncertain retry (`retryingUnsure`), keep checking the typed name against every OTHER member (dropping only this member's own
  // current display name if already in `s.bots`), so a retry can keep its own name without ever colliding with another member's name
  // or submitting an empty / overlong name.
  const ownOnTeam = gone && chosen ? (s.bots.find((b) => b.name === chosen.name)?.display_name ?? null) : null;
  const problem =
    chosen && (!gone || retryingUnsure)
      ? offer.renames
        ? nameProblem(name, gone ? otherMemberNames(offer.names, ownOnTeam) : offer.names)
        : null
      : null;
  const shown = offer.renames ? finalName(name) : (chosen?.displayName ?? "");
  // A name over the limit is said in the kit's own words, which the field's line shows by itself, so the button's reason is the same sentence
  // and the dialog never says one problem two ways.
  const problemText =
    problem === "empty" ? t("addm.err.empty") : problem === "long" ? t("ui.limit", { n: MAX_MEMBER_NAME }) : problem === "taken" ? t("addm.err.taken", { name: shown }) : undefined;
  const steps = stepsFor(role);
  const n = steps.indexOf(step) + 1;
  // Why the primary button cannot be pressed: offline, or no name yet, or a name that is not one. It stays reachable by the
  // keyboard, so the reason is read (the kit's Button). The name is checked at every step after the role's, since the team can change
  // while the dialog is open: a name that becomes another member's after the person has moved on would otherwise be added, refused as a
  // rename, and lost, with nothing said (CodeRabbit, 5 Dec 2026).
  // A role that has left the offer comes first: the runtime would refuse it whatever the name, and the name it has may now be the member's own.
  // When retrying an uncertain add with the same `addId`, allow confirming even if a refresh removed the role from `offer.roles`
  // or filled `memberLimit` (our own lost-reply add may have succeeded), while still honoring offline and name checks.
  const offerWhy = retryingUnsure && offer.atLimit && s.conn === "open" ? null : offer.why;
  const blocked = offerWhy ?? (step === "role" ? null : (supersededText ?? racedText ?? (retryingUnsure ? null : goneText) ?? problemText ?? null));

  const pick = (r: AddRole) => {
    // Back keeps the choice, and a second role starts from its own name and its own idempotency id.
    if (role !== r.name) {
      setPicked(r);
      setName(r.displayName);
      attemptRef.current = { role: r.name, id: makeAddId() };
    }
    setFailed(null);
    setRaced(null);
    setSuperseded(null);
    setUnsureRole(null);
    setStep("name");
  };
  const back = () => {
    setFailed(null);
    setRaced(null);
    setSuperseded(null);
    // Keep `unsureRole` when stepping back from Connect to Name to fix a taken name on an uncertain retry; clear it when returning to Role.
    const toName = step === "connect" && (!gone || retryingUnsure) && !racedText && !supersededText;
    if (!toName) setUnsureRole(null);
    setStep(toName ? "name" : "role");
  };
  /** Adds the member from its template. `connect` is the step's Connect: the member is added, and the sign-ins open after. */
  const add = async (connect: boolean) => {
    if (!chosen || adding.current || blocked) return;
    adding.current = true;
    setBusy(true);
    setFailed(null);
    const addedIn = s.shops.current;
    if (!attemptRef.current || attemptRef.current.role !== chosen.name) {
      attemptRef.current = { role: chosen.name, id: makeAddId() };
    }
    const addId = attemptRef.current.id;
    try {
      // The rename is the store's held one, as the add is: `bots.rename` names the shop too, so a custom name never lands on another
      // workspace, and `addId` ensures a lost-reply retry is only renamed when this attempt created the member.
      const { displayName } = await addTeamMember({
        member: chosen,
        typed: name,
        renames: offer.renames,
        addId,
        add: s.teamAdd,
        rename: s.teamRename,
        ...(onTeam ? { onTeam } : {}),
      });
      attemptRef.current = null;
      setUnsureRole(null);
      const next = afterAdd({ connect, signIn: needsSignIn(chosen.name), addedIn, shops: getStore().getState().shops });
      onAdded(chosen.name, displayName, next.later);
      if (next.customize) s.openPage("customize");
    } catch (e) {
      if (e instanceof AddRaced) {
        // Another device already added this role: adopt the runtime's team state, never rename over the other device's custom name,
        // and show the honest message.
        onTeam?.(e.team);
        attemptRef.current = null;
        setUnsureRole(null);
        setSuperseded(null);
        setRaced(chosen.name);
        setFailed({ text: addFailureText(e, chosen.displayName), why: "" });
      } else if (e instanceof AddSuperseded) {
        // Our lost-reply add committed and another device removed the member: end retries for this rejected addId
        // and require an explicit new attempt before generating another id.
        attemptRef.current = null;
        setUnsureRole(null);
        setRaced(null);
        setSuperseded(chosen.name);
        setFailed({ text: addFailureText(e, chosen.displayName), why: "" });
      } else {
        // What the person chose and its `addId` are kept: Try again retries the same attempt. A refusal made nothing, while an add
        // that got no reply may have made the member (`AddUnsure`), so the dialog does not claim it did not.
        if (e instanceof AddUnsure) setUnsureRole(chosen.name);
        setFailed({ text: addFailureText(e, shown), why: reasonOf(e) });
      }
      adding.current = false;
      setBusy(false);
    }
  };
  const onLast = addsAt(role, step);
  const primary = (
    <Button
      kind="primary"
      busy={busy}
      busyLabel={t("addm.adding")}
      why={blocked ?? undefined}
      onClick={() => (onLast ? void add(false) : setStep("connect"))}
      testId="addm-add"
    >
      {failed && (retryingUnsure || !goneText) && !racedText && !supersededText ? t("addm.again") : onLast ? t("addm.add", { name: shown }) : t("addm.next")}
    </Button>
  );

  return (
    <div className="upd-veil" data-testid="addm-veil" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={box}
        className="upd-dlg am u5-addm"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        aria-busy={busy || undefined}
        data-testid="addm"
        data-step={step}
        onKeyDown={(e) => {
          // Enter in the name field adds, as a form does, but never a step the person has not read, and never the Enter that only
          // commits a Thai, Japanese, Korean or Chinese word being typed (lib/ime.ts).
          if (e.key === "Enter" && step === "name" && (e.target as HTMLElement).tagName === "INPUT" && !composing(e)) {
            e.preventDefault();
            if (blocked) return;
            if (onLast) void add(false);
            else setStep("connect");
          }
        }}
      >
        <h2 id={`${id}-t`} className="upd-dlg-t">
          {t("addm.title")}
        </h2>
        <p className="am-step" data-testid="addm-step">
          {t("addm.step", { n, total: steps.length })}
        </p>

        {step === "role" && (
          <div className="am-body">
            {offer.atLimit && offer.limit !== undefined && (
              <p className="am-err" role="status" data-testid="addm-limit">
                {t("team.why.limit", { max: offer.limit })}
              </p>
            )}
            {offer.roles.length > 0 && (
              <div className="u5-sentence">
                <label htmlFor={`${id}-sentence`} className="u5-sentence-lbl">
                  {t("team.add.sentenceLabel")}
                </label>
                <div className="u5-sentence-row">
                  <input
                    id={`${id}-sentence`}
                    type="text"
                    className="u5-sentence-in"
                    value={sentence}
                    maxLength={140}
                    placeholder={t("team.add.sentencePlaceholder")}
                    onChange={(e) => setSentence(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !composing(e)) {
                        e.preventDefault();
                        if (matchedRole) pick(matchedRole);
                      }
                    }}
                    data-testid="addm-sentence"
                  />
                  {matchedRole && (
                    <Button kind="primary" onClick={() => pick(matchedRole)} testId="addm-sentence-pick">
                      {t("team.add.pick")}
                    </Button>
                  )}
                </div>
                {sentence.trim() !== "" && !matchedRole && (
                  <p className="u5-sentence-note" role="status" data-testid="addm-sentence-nomatch">
                    {t("team.add.sentenceNoMatch")}
                  </p>
                )}
                {sentence.trim() !== "" && onCreateFromSentence && (
                  <div>
                    <Button
                      kind="secondary"
                      onClick={() => onCreateFromSentence(sentence.trim())}
                      testId="addm-sentence-create"
                    >
                      {t("msent.fromAddMember")}
                    </Button>
                  </div>
                )}
              </div>
            )}
            {offer.roles.length > 0 ? (
              <div role="group" aria-label={t("addm.roles")} className="am-roles">
                {offer.roles.map((r, i) => (
                  <RoleTile
                    key={r.name}
                    role={r}
                    on={role === r.name}
                    matched={matchedRole?.name === r.name}
                    onPick={() => pick(r)}
                    first={i === 0 ? (el) => void (roleFocus.current = el) : undefined}
                  />
                ))}
              </div>
            ) : (
              <p className="am-none" data-testid="addm-none">
                {offer.failed ? t("addm.noRolesRead") : t("addm.noRoles")}
              </p>
            )}
            {/* Start from scratch opens Character Studio when the caller provides `onStartFromScratch`; otherwise stays disabled with its reason. */}
            {onStartFromScratch ? (
              <>
                <button
                  type="button"
                  className="am-scratch"
                  ref={offer.roles.length === 0 ? (el) => void (roleFocus.current = el) : undefined}
                  aria-describedby={`${id}-scratch`}
                  onClick={onStartFromScratch}
                  data-testid="addm-scratch"
                >
                  {t("addm.scratch")}
                </button>
                <span id={`${id}-scratch`} className="vh">
                  {t("char.scratchDesc")}
                </span>
                <p className="am-why" data-testid="addm-scratch-why">
                  {t("char.scratchDesc")}
                </p>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="am-scratch"
                  ref={offer.roles.length === 0 ? (el) => void (roleFocus.current = el) : undefined}
                  aria-disabled="true"
                  aria-describedby={`${id}-scratch`}
                  title={t("addm.scratchWhy")}
                  data-testid="addm-scratch"
                >
                  {t("addm.scratch")}
                </button>
                <span id={`${id}-scratch`} className="vh">
                  {t("addm.scratchWhy")}
                </span>
                <p className="am-why" data-testid="addm-scratch-why">
                  {t("addm.scratchWhy")}
                </p>
              </>
            )}
          </div>
        )}

        {step === "name" && chosen && (
          <div className="am-body">
            <div ref={(el) => void (nameFocus.current = el?.querySelector("input") ?? null)}>
              <Field
                label={t("addm.name")}
                value={offer.renames ? name : chosen.displayName}
                onChange={(v) => setName(typedName(v))}
                disabled={!offer.renames || busy}
                help={offer.renames ? t("addm.nameHelp", { max: MAX_MEMBER_NAME }) : t("addm.nameFixed", { name: chosen.displayName })}
                {...(problem === "taken" || problem === "long" ? { error: problemText, showError: true } : {})}
                limit={MAX_MEMBER_NAME}
                testId="addm-name"
              />
            </div>
            <h3 className="am-h" id={`${id}-p`}>
              {t("addm.powers", { name: shown || chosen.displayName })}
            </h3>
            <ul className="am-powers" aria-labelledby={`${id}-p`} data-testid="addm-powers">
              {powerRows(chosen.name).map((p) => (
                <li key={p.id} className="am-power" data-testid={`addm-power-${p.id}`}>
                  <span className="am-cap">{p.label}</span>
                  {/* the three answers are drawn, as the flow has them, but none can be chosen: this shows what the member does today */}
                  <span className="am-ans" data-answer={p.standing}>
                    <span className="vh">{t("addm.today")} </span>
                    {t(p.standing === "allowed" ? "addm.allowed" : "addm.ask")}
                    <Icon name="chevron-down" size={12} />
                  </span>
                </li>
              ))}
            </ul>
            <p className="am-why" data-testid="addm-powers-why">
              {t("addm.powersWhy", { name: shown || chosen.displayName })}
            </p>
          </div>
        )}

        {step === "connect" && chosen && (
          <div className="am-body">
            <h3 className="am-h">{t("addm.connect.title", { name: shown })}</h3>
            <p>{t("addm.connect.line", { name: shown })}</p>
          </div>
        )}

        {/* The name field is on the step before, so a name that has become another member's while the dialog stayed open is said here, where
            Connect and Later are held for it, and Back goes to the field. */}
        {/* A role the team read took off the offer while the dialog was open: said on the step, where Add, Connect and Later are held for
            it, and not while an add is under way, whose own answer takes the role off the offer as it lands. It stands in for the failure
            before it, since a Try again would be refused. */}
        {step !== "role" && goneText && !retryingUnsure && !racedText && !supersededText && !busy && (
          <div className="am-err" role="alert" data-testid="addm-gone">
            <strong>{goneText}</strong>
          </div>
        )}

        {step === "connect" && problemText && (!goneText || retryingUnsure) && !racedText && !supersededText && (
          <div className="am-err" role="alert" data-testid="addm-name-problem">
            <strong>{problemText}</strong>
          </div>
        )}

        {failed && (!goneText || retryingUnsure || racedText || supersededText) && (
          <div className="am-err" role="alert" data-testid="addm-error">
            <strong>{failed.text}</strong>
            {failed.why && <span> {failed.why}</span>}
          </div>
        )}

        <div className="upd-dlg-f am-foot">
          {step === "role" && (
            <Button kind="quiet" onClick={close} testId="addm-close">
              {t("addm.close")}
            </Button>
          )}
          {step === "name" && (
            <>
              <Button kind="quiet" disabled={busy} onClick={back} testId="addm-back">
                {t("addm.back")}
              </Button>
              <span ref={(el) => void (primaryFocus.current = el?.querySelector("button") ?? null)}>{primary}</span>
            </>
          )}
          {step === "connect" && (
            <>
              <Button kind="quiet" disabled={busy} onClick={back} testId="addm-back">
                {t("addm.back")}
              </Button>
              <Button kind="secondary" busy={busy} busyLabel={t("addm.adding")} why={blocked ?? undefined} onClick={() => void add(false)} testId="addm-later">
                {t("addm.connect.later")}
              </Button>
              <span ref={(el) => void (connectFocus.current = el?.querySelector("button") ?? null)}>
                <Button kind="primary" busy={busy} busyLabel={t("addm.adding")} why={blocked ?? undefined} onClick={() => void add(true)} testId="addm-connect">
                  {/* Both choices keep their words after a refusal, which the alert explains: a Try again here would repeat Connect even
                      for an owner who had pressed Later, and open Customize they did not ask for (CodeRabbit, 5 Dec 2026). */}
                  {t("addm.connect.yes")}
                </Button>
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
