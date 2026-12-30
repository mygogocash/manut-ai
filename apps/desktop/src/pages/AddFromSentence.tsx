// Add a team member from one sentence (item 386b; docs/design/team-first/README.md step 7b):
// Step 1: The owner describes who they want in one sentence.
// Step 2: Structured preview showing the real worker job they can run (or honestly stating talk-only when no real
// job matches) plus plain-sentence powers strictly limited to `Asks first` and `Never` for writes and zero controls
// for reads. Nothing is saved until the owner explicitly confirms.
import { instructionCharCount, weakensApprovals } from "@manut/agent-prompts";
import {
  CHARACTER_JOB_KINDS,
  MAX_CHARACTERS_PER_WORKSPACE,
  MAX_CHARACTER_NAME_CHARS,
  MAX_CHARACTER_ROLE_CHARS,
  MAX_MEMBER_SENTENCE_CHARS,
  jobTemplateSeed,
  type CharacterJobKind,
  type CharacterProfile,
  type MemberSentenceProposal,
} from "@manut/character-agents";
import { lookOf } from "@manut/faces";
import {
  mergeCharacterPowersToNever,
  parseWriteChoice,
  type WriteChoice,
} from "@manut/member-grants";
import { capabilitiesForJobKind, jobLabelIdFor, type JobLabelId } from "@manut/shop-jobs";
import { Button, Tag } from "@manut/ui-kit";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { t, type Key } from "../i18n";
import { composing } from "../lib/ime";
import { proposeMemberFromSentence, saveCharacter } from "../runtime/characters";
import { DrawnFace } from "../ui";
import { useDialogFocus } from "../ui/ConfirmDialog";
import { Icon } from "../ui/icons";
import { customMemberPowerRows } from "./memberPowers";
import "./addFromSentence.css";

export interface AddFromSentenceProps {
  shopId: string;
  existingNames: readonly string[];
  initialSentence?: string;
  onClose: () => void;
  onCreated: (character: CharacterProfile) => void;
}

const JOB_LABEL_KEY: Readonly<Partial<Record<JobLabelId, Key>>> = {
  reply: "msent.job.reply",
  post: "msent.job.post",
  page: "msent.job.page",
  prices: "msent.job.prices",
  summary: "msent.job.summary",
};

export function jobKindLabel(kind: CharacterJobKind): string {
  const labelId = jobLabelIdFor(kind);
  const key = labelId ? JOB_LABEL_KEY[labelId] : undefined;
  return key ? t(key) : kind;
}

function onPreviewRadioKeyDown(
  e: KeyboardEvent<HTMLDivElement>,
  powerId: string,
  current: WriteChoice,
  busy: boolean,
  onSelect: (powerId: string, choice: WriteChoice) => void,
) {
  if (busy) return;
  let next: WriteChoice | null = null;
  if (e.key === "ArrowRight" || e.key === "ArrowDown") next = current === "ask" ? "never" : "ask";
  else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = current === "never" ? "ask" : "never";
  else if (e.key === "Home") next = "ask";
  else if (e.key === "End") next = "never";
  if (!next) return;
  e.preventDefault();
  onSelect(powerId, next);
  e.currentTarget.querySelector<HTMLButtonElement>(`[data-choice="${next}"]`)?.focus();
}

export function AddFromSentence(props: AddFromSentenceProps) {
  return createPortal(<AddFromSentenceCard {...props} />, document.body);
}

export function AddFromSentenceCard({
  shopId,
  existingNames,
  initialSentence = "",
  onClose,
  onCreated,
}: AddFromSentenceProps) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<"sentence" | "preview">("sentence");
  const [sentence, setSentence] = useState(initialSentence);
  const [proposal, setProposal] = useState<MemberSentenceProposal | null>(null);
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [jobKind, setJobKind] = useState<CharacterJobKind | null>(null);
  const [neverPowers, setNeverPowers] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const shopRef = useRef(shopId);
  shopRef.current = shopId;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const prevShopRef = useRef(shopId);
  useEffect(() => {
    if (prevShopRef.current !== shopId) {
      prevShopRef.current = shopId;
      setStep("sentence");
      setProposal(null);
      setError(null);
    }
  }, [shopId]);

  const close = () => {
    if (!busy) onClose();
  };
  useDialogFocus(box, step === "sentence" ? inputRef : nameRef, close);

  const sentenceCount = instructionCharCount(sentence);

  const handlePreview = () => {
    setError(null);
    const res = proposeMemberFromSentence({ sentence, existingNames });
    if (!res.ok) {
      if (res.reason === "empty") setError(t("msent.err.empty"));
      else if (res.reason === "too_long") setError(t("msent.err.tooLong", { max: MAX_MEMBER_SENTENCE_CHARS }));
      else if (res.reason === "weakens_approvals") setError(t("msent.err.weakens"));
      else setError(t("msent.err.empty"));
      return;
    }
    setProposal(res.proposal);
    setName(res.proposal.name);
    setRole(res.proposal.role);
    setJobKind(res.proposal.jobKind);
    setNeverPowers(res.proposal.neverPowers);
    setStep("preview");
  };

  const handleJobChange = (nextRaw: string) => {
    const nextJob = CHARACTER_JOB_KINDS.includes(nextRaw as CharacterJobKind) ? (nextRaw as CharacterJobKind) : null;
    setJobKind(nextJob);
    if (proposal) {
      const seed = jobTemplateSeed(nextJob, proposal.sentence);
      setProposal((prev) =>
        prev
          ? {
              ...prev,
              look: seed.look,
              soul: seed.soul,
              skills: seed.skills,
              ...(nextJob !== "reply" ? { draftOnlyHint: false } : {}),
            }
          : prev,
      );
    }
    if (!nextJob) {
      setNeverPowers([]);
      return;
    }
    const caps = capabilitiesForJobKind(nextJob);
    const basePowers = proposal?.powers ?? { externalWrites: "ask" as const, shellCommands: "never" as const, spendMoney: "never" as const };
    const defaultExternal: WriteChoice =
      basePowers.externalWrites === "never" && proposal?.jobKind === nextJob ? "never" : "ask";
    setNeverPowers(
      mergeCharacterPowersToNever(caps, {
        externalWrites: defaultExternal,
        shellCommands: "never",
        spendMoney: "never",
      }),
    );
  };

  const handleChoosePower = (powerId: string, rawChoice: WriteChoice) => {
    const choice = parseWriteChoice(rawChoice);
    if (choice === null || !jobKind) return;
    const writeIds = capabilitiesForJobKind(jobKind)
      .filter((c) => c.access === "write")
      .map((c) => c.id);
    if (!writeIds.includes(powerId)) return;
    setNeverPowers((prev) => {
      const next = new Set(prev.filter((p) => writeIds.includes(p)));
      if (choice === "never") next.add(powerId);
      else next.delete(powerId);
      return writeIds.filter((p) => next.has(p));
    });
  };

  const handleConfirm = async () => {
    if (!proposal || busy) return;
    const cleanName = name.trim();
    if (!cleanName) {
      setError(t("msent.err.nameRequired"));
      return;
    }
    const cleanRole = role.trim() || proposal.role;
    if (weakensApprovals(cleanName) || weakensApprovals(cleanRole)) {
      setError(t("msent.err.weakens"));
      return;
    }
    setBusy(true);
    setError(null);
    const targetShop = shopId;
    try {
      const writeCaps = jobKind
        ? capabilitiesForJobKind(jobKind).filter((c) => c.access === "write")
        : [];
      const allWritesBlocked = !jobKind || writeCaps.every((cap) => neverPowers.includes(cap.id));
      const externalWrites: WriteChoice = allWritesBlocked ? "never" : "ask";
      const res = await saveCharacter(targetShop, {
        name: cleanName,
        role: cleanRole,
        look: proposal.look,
        soul: proposal.soul,
        skills: proposal.skills,
        connectors: [],
        powers: {
          externalWrites,
          shellCommands: "never",
          spendMoney: "never",
        },
        ...(jobKind ? { jobKind, neverPowers: [...neverPowers] } : {}),
        sentence: proposal.sentence,
      });
      if (!mountedRef.current || shopRef.current !== targetShop) return;
      if (!res.ok) {
        if (res.reason === "weakens_approvals") setError(t("msent.err.weakens"));
        else if (res.reason === "too_many_items") setError(t("msent.err.limitReached", { max: MAX_CHARACTERS_PER_WORKSPACE }));
        else setError(t("msent.err.saveFailed"));
        return;
      }
      onCreated(res.character);
    } catch {
      if (mountedRef.current && shopRef.current === targetShop) {
        setError(t("msent.err.saveFailed"));
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const previewName = name.trim() || proposal?.name || "";
  const previewRows =
    proposal && jobKind
      ? customMemberPowerRows(
          "ch-preview",
          previewName,
          jobKind,
          { externalWrites: neverPowers.length > 0 ? "never" : "ask", shellCommands: "never", spendMoney: "never" },
          neverPowers,
        )
      : [];

  return (
    <div
      className="upd-veil"
      data-testid="afs-veil"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        ref={box}
        className="afs-dlg"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-busy={busy || undefined}
        data-testid="afs-dialog"
        data-step={step}
      >
        <header className="afs-head">
          <div>
            <h2 id={`${id}-title`} className="afs-title">
              {t("msent.title")}
            </h2>
            <p className="afs-step" data-testid="afs-step">
              {t(step === "sentence" ? "msent.step1" : "msent.step2")}
            </p>
          </div>
          <Button kind="icon" label={t("char.close")} onClick={close} disabled={busy} testId="afs-close">
            <Icon name="x" />
          </Button>
        </header>

        {step === "sentence" ? (
          <div className="afs-body">
            <div className="afs-field">
              <label htmlFor={`${id}-input`} className="afs-label">
                {t("msent.promptLabel")}
              </label>
              <textarea
                id={`${id}-input`}
                ref={inputRef}
                className="afs-textarea"
                aria-describedby={`${id}-hint ${id}-count`}
                value={sentence}
                maxLength={MAX_MEMBER_SENTENCE_CHARS}
                placeholder={t("msent.promptPlaceholder")}
                onChange={(e) => {
                  setSentence(e.target.value);
                  if (error) setError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !composing(e)) {
                    e.preventDefault();
                    handlePreview();
                  }
                }}
                data-testid="afs-input"
              />
              <div className="afs-meta-row">
                <p id={`${id}-hint`} className="afs-hint">{t("msent.promptHint")}</p>
                <span id={`${id}-count`} className="afs-count" data-testid="afs-count">
                  {t("msent.count", { used: sentenceCount, max: MAX_MEMBER_SENTENCE_CHARS })}
                </span>
              </div>
            </div>

            {error && (
              <p className="afs-err" role="alert" data-testid="afs-error">
                {error}
              </p>
            )}

            <div className="afs-foot">
              <Button kind="quiet" onClick={close} disabled={busy} testId="afs-cancel">
                {t("msent.cancel")}
              </Button>
              <Button kind="primary" onClick={handlePreview} disabled={busy} testId="afs-preview-btn">
                {t("msent.previewBtn")}
              </Button>
            </div>
          </div>
        ) : (
          proposal && (
            <div className="afs-body" data-testid="afs-preview">
              <div className="afs-preview-hero">
                <DrawnFace look={lookOf(proposal.look)} size={64} label={previewName} />
                <div className="afs-preview-fields">
                  <div className="afs-field">
                    <label htmlFor={`${id}-name`} className="afs-label">
                      {t("msent.nameLabel")}
                    </label>
                    <input
                      id={`${id}-name`}
                      ref={nameRef}
                      type="text"
                      className="afs-input"
                      value={name}
                      maxLength={MAX_CHARACTER_NAME_CHARS}
                      disabled={busy}
                      onChange={(e) => {
                        setName(e.target.value);
                        if (error) setError(null);
                      }}
                      data-testid="afs-name"
                    />
                  </div>
                  <div className="afs-field">
                    <label htmlFor={`${id}-role`} className="afs-label">
                      {t("msent.roleLabel")}
                    </label>
                    <input
                      id={`${id}-role`}
                      type="text"
                      className="afs-input"
                      value={role}
                      maxLength={MAX_CHARACTER_ROLE_CHARS}
                      disabled={busy}
                      onChange={(e) => {
                        setRole(e.target.value);
                        if (error) setError(null);
                      }}
                      data-testid="afs-role"
                    />
                  </div>
                </div>
              </div>

              <section className="afs-sec" aria-labelledby={`${id}-job-h`} data-testid="afs-job">
                <h3 id={`${id}-job-h`} className="afs-sec-h">
                  {t("msent.jobHeading", { name: previewName })}
                </h3>
                <div className="afs-field">
                  <label htmlFor={`${id}-job-sel`} className="afs-label">
                    {t("msent.jobSelectLabel")}
                  </label>
                  <select
                    id={`${id}-job-sel`}
                    className="afs-select"
                    value={jobKind ?? ""}
                    disabled={busy}
                    onChange={(e) => handleJobChange(e.target.value)}
                    data-testid="afs-job-select"
                  >
                    {CHARACTER_JOB_KINDS.map((kind) => (
                      <option key={kind} value={kind}>
                        {jobKindLabel(kind)}
                      </option>
                    ))}
                    <option value="">{t("msent.job.talk_only")}</option>
                  </select>
                </div>
                {proposal.unsupportedHint && jobKind === null && (
                  <p className="afs-info" role="status" data-testid="afs-unsupported-note">
                    {t("msent.unsupportedNote", { name: previewName })}
                  </p>
                )}
                {proposal.draftOnlyHint && jobKind === "reply" && (
                  <p className="afs-info" role="status" data-testid="afs-draft-only-note">
                    {t("msent.draftOnlyNote", { name: previewName })}
                  </p>
                )}
              </section>

              <section className="afs-sec" aria-labelledby={`${id}-pow-h`} data-testid="afs-powers">
                <h3 id={`${id}-pow-h`} className="afs-sec-h">
                  {t("msent.powersHeading", { name: previewName })}
                </h3>
                {jobKind === null ? (
                  <p className="afs-hint" data-testid="afs-talk-only-note">
                    {t("msent.talkOnlyNote", { name: previewName })}
                  </p>
                ) : (
                  <>
                    <ul className="afs-powers" data-testid="afs-powers-list">
                      {previewRows.map((p) => {
                        const sentenceId = `${id}-p-${p.id}`;
                        return (
                          <li
                            key={p.id}
                            className="afs-power-row"
                            data-testid={`afs-power-${p.id}`}
                            data-access={p.access}
                            data-answer={p.answer}
                          >
                            <span id={sentenceId} className="afs-power-sentence">
                              {p.sentence}
                            </span>
                            {!p.hasControl ? (
                              <Tag tone="ok">{t("addm.allowed")}</Tag>
                            ) : (
                              <div
                                className="afs-seg"
                                role="radiogroup"
                                aria-label={t("mpow.groupLabel", { power: p.label, name: previewName })}
                                aria-describedby={sentenceId}
                                data-testid={`afs-power-${p.id}-control`}
                                onKeyDown={(e) =>
                                  onPreviewRadioKeyDown(
                                    e,
                                    p.id,
                                    p.answer === "never" ? "never" : "ask",
                                    busy,
                                    handleChoosePower,
                                  )
                                }
                              >
                                {p.choices.map((choice) => {
                                  const checked = p.answer === choice;
                                  return (
                                    <button
                                      key={choice}
                                      type="button"
                                      role="radio"
                                      className={`afs-opt${checked ? " afs-on" : ""}`}
                                      aria-checked={checked}
                                      tabIndex={checked ? 0 : -1}
                                      disabled={busy}
                                      data-choice={choice}
                                      data-testid={`afs-power-${p.id}-${choice}`}
                                      onClick={() => handleChoosePower(p.id, choice)}
                                    >
                                      {t(choice === "ask" ? "addm.ask" : "powers.never")}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                    <p className="afs-hint" data-testid="afs-powers-rule">
                      {t("msent.powersRule")}
                    </p>
                  </>
                )}
              </section>

              {error && (
                <p className="afs-err" role="alert" data-testid="afs-error">
                  {error}
                </p>
              )}

              <div className="afs-foot">
                <Button
                  kind="quiet"
                  className="afs-foot-lead"
                  disabled={busy}
                  onClick={() => {
                    setError(null);
                    setStep("sentence");
                  }}
                  testId="afs-back"
                >
                  {t("msent.back")}
                </Button>
                <Button kind="quiet" disabled={busy} onClick={close} testId="afs-cancel">
                  {t("msent.cancel")}
                </Button>
                <Button
                  kind="primary"
                  busy={busy}
                  busyLabel={t("msent.saving")}
                  onClick={() => void handleConfirm()}
                  testId="afs-confirm"
                >
                  {name.trim() ? t("msent.confirm", { name: name.trim() }) : t("msent.confirmBlank")}
                </Button>
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
}
