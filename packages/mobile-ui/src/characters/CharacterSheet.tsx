import {
  ANSWER_LENGTHS,
  ANSWER_TONES,
  weakensApprovals,
  type AnswerLength,
  type AnswerTone,
} from "@manut/agent-prompts";
import {
  CHARACTER_CONNECTOR_KINDS,
  CHARACTER_PRESETS,
  draftFromPreset,
  validateCharacter,
  type CharacterConnectorKind,
  type CharacterConnectorRef,
  type CharacterPowerMode,
  type CharacterPowers,
  type CharacterProfile,
} from "@manut/character-agents";
import { ACCESSORIES, lookOf, SWATCHES, type Accessory, type SwatchId } from "@manut/faces";
import { useEffect, useState } from "react";
import { CharacterFace } from "../frame/Face";
import { CHARACTER_WORDS_EN, type CharacterWords } from "./words";
import "./characters.css";

const MAX_STARTERS = 4;
const MAX_CONNECTORS = 12;

export interface CharacterSheetProps {
  initial?: CharacterProfile | null;
  editable?: boolean;
  words?: CharacterWords;
  onClose: () => void;
  onSave: (character: CharacterProfile) => void | Promise<void>;
  onDelete?: (id: string) => void | Promise<void>;
}

/** Responsive sheet for creating, viewing, or editing a workspace character on Web `/app/` and Phone. */
export function CharacterSheet({
  initial = null,
  editable = true,
  words = CHARACTER_WORDS_EN,
  onClose,
  onSave,
  onDelete,
}: CharacterSheetProps) {
  const seed = initial
    ? {
        name: initial.name,
        role: initial.role,
        colour: initial.look.colour,
        accessory: initial.look.accessory,
        persona: initial.soul.persona,
        tone: initial.soul.tone,
        length: initial.soul.length,
        boundaries: initial.soul.boundaries,
        starterPrompts: [...initial.soul.starterPrompts],
        skills: [...initial.skills],
        connectors: [...initial.connectors],
        powers: { ...initial.powers },
        presetId: initial.presetId ?? "",
      }
    : (() => {
        const p = draftFromPreset("sales_closer");
        return {
          name: p.name,
          role: p.role,
          colour: p.look.colour,
          accessory: p.look.accessory,
          persona: p.soul.persona,
          tone: p.soul.tone,
          length: p.soul.length,
          boundaries: p.soul.boundaries,
          starterPrompts: [...p.soul.starterPrompts],
          skills: [...p.skills],
          connectors: [] as CharacterConnectorRef[],
          powers: {
            externalWrites: p.powers?.externalWrites ?? "ask",
            shellCommands: p.powers?.shellCommands ?? "never",
            spendMoney: p.powers?.spendMoney ?? "never",
          } as CharacterPowers,
          presetId: p.presetId ?? "sales_closer",
        };
      })();

  const [presetId, setPresetId] = useState(seed.presetId);
  const [name, setName] = useState(seed.name);
  const [role, setRole] = useState(seed.role);
  const [colour, setColour] = useState<SwatchId>(seed.colour);
  const [accessory, setAccessory] = useState<Accessory>(seed.accessory);
  const [persona, setPersona] = useState(seed.persona);
  const [tone, setTone] = useState<AnswerTone>(seed.tone);
  const [length, setLength] = useState<AnswerLength>(seed.length);
  const [boundaries, setBoundaries] = useState(seed.boundaries);
  const [starterPrompts, setStarterPrompts] = useState<string[]>(seed.starterPrompts);
  const [starterDraft, setStarterDraft] = useState("");
  const [skills, setSkills] = useState<string[]>(seed.skills);
  const [skillDraft, setSkillDraft] = useState("");
  const [connectors, setConnectors] = useState<CharacterConnectorRef[]>(seed.connectors);
  const [connKind, setConnKind] = useState<CharacterConnectorKind>("mcp");
  const [connId, setConnId] = useState("");
  const [connLabel, setConnLabel] = useState("");
  const [connReadOnly, setConnReadOnly] = useState(true);
  const [powers, setPowers] = useState<CharacterPowers>(seed.powers);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onClose]);

  const appliesWeak =
    weakensApprovals(name) ||
    weakensApprovals(role) ||
    weakensApprovals(persona) ||
    weakensApprovals(boundaries) ||
    starterPrompts.some((sp) => weakensApprovals(sp)) ||
    skills.some((s) => weakensApprovals(s));

  const pickPreset = (id: string) => {
    const p = draftFromPreset(id);
    setPresetId(id);
    setName(p.name);
    setRole(p.role);
    setColour(p.look.colour);
    setAccessory(p.look.accessory);
    setPersona(p.soul.persona);
    setTone(p.soul.tone);
    setLength(p.soul.length);
    setBoundaries(p.soul.boundaries);
    setStarterPrompts([...p.soul.starterPrompts]);
    setStarterDraft("");
    setSkills([...p.skills]);
    setConnectors([]);
    setConnId("");
    setConnLabel("");
    setConnReadOnly(true);
    setPowers({
      externalWrites: p.powers?.externalWrites ?? "ask",
      shellCommands: p.powers?.shellCommands ?? "never",
      spendMoney: p.powers?.spendMoney ?? "never",
    });
    setError(null);
  };

  const setPower = (field: keyof CharacterPowers, mode: CharacterPowerMode) => {
    setPowers((prev) => ({ ...prev, [field]: mode }));
  };

  const addStarter = () => {
    const v = starterDraft.trim();
    if (!v || starterPrompts.length >= MAX_STARTERS) return;
    if (!starterPrompts.some((s) => s.toLowerCase() === v.toLowerCase())) {
      setStarterPrompts((prev) => [...prev, v]);
    }
    setStarterDraft("");
  };

  const addConnector = () => {
    const id = connId.trim();
    if (!id || connectors.length >= MAX_CONNECTORS) return;
    const key = `${connKind}:${id.toLowerCase()}`;
    if (connectors.some((c) => `${c.kind}:${c.id.toLowerCase()}` === key)) {
      setConnId("");
      setConnLabel("");
      return;
    }
    const label = connLabel.trim();
    setConnectors((prev) => [
      ...prev,
      {
        kind: connKind,
        id,
        label: label || id,
        readOnly: connReadOnly,
      },
    ]);
    setConnId("");
    setConnLabel("");
    setConnReadOnly(true);
  };

  const handleSave = async () => {
    if (!editable || busy || appliesWeak) return;
    const checked = validateCharacter({
      ...(initial ? { id: initial.id } : {}),
      name,
      role,
      look: { colour, accessory },
      soul: {
        persona,
        tone,
        length,
        boundaries,
        starterPrompts,
      },
      skills,
      connectors,
      powers,
      ...(presetId ? { presetId } : {}),
    });
    if (!checked.ok) {
      setError(checked.reason === "weakens_approvals" ? words.errorWeakens : words.errorFields);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave(checked.character);
    } catch {
      setError(words.saveFailed);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!initial || !editable || !onDelete || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onDelete(initial.id);
    } catch {
      setError(words.deleteFailed);
    } finally {
      setBusy(false);
    }
  };

  const canSave = editable && !busy && !appliesWeak && name.trim().length > 0 && role.trim().length > 0;
  const previewLook = lookOf({ colour, accessory });

  return (
    <div
      className="cs-mob-back"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="cs-mob-sheet" role="dialog" aria-modal="true" data-testid="mob-char-sheet">
        <header className="cs-mob-head">
          <h2 className="cs-mob-title">
            {!editable ? words.detailsTitle : initial ? words.editTitle : words.newTitle}
          </h2>
          <button type="button" className="cs-mob-btn" onClick={onClose} disabled={busy} data-testid="mob-char-close">
            {words.close}
          </button>
        </header>

        <div className="cs-mob-body">
          <div className="cs-mob-preview" data-testid="mob-char-preview">
            <CharacterFace look={previewLook} size={48} />
            <div className="cs-mob-preview-text">
              <span className="cs-mob-preview-name">{name.trim() || words.untitled}</span>
              <span className="cs-mob-preview-role">{role.trim() || words.noRole}</span>
            </div>
          </div>

          {!editable && (
            <p className="cs-mob-hint" role="status" data-testid="mob-char-readonly">
              {words.readOnlyNotice}
            </p>
          )}

          {!initial && editable && (
            <section className="cs-mob-sec">
              <span className="cs-mob-label">{words.presetLabel}</span>
              <div className="cs-mob-chips">
                {CHARACTER_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="cs-mob-chip"
                    aria-pressed={presetId === p.id}
                    onClick={() => pickPreset(p.id)}
                    data-testid={`mob-char-preset-${p.id}`}
                  >
                    {p.name || words.blankPreset}
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="cs-mob-sec">
            <label className="cs-mob-label" htmlFor="mob-char-name">{words.nameLabel}</label>
            <input
              id="mob-char-name"
              className="cs-mob-in"
              value={name}
              disabled={!editable || busy}
              onChange={(e) => setName(e.target.value)}
              data-testid="mob-char-name"
            />
            <label className="cs-mob-label" htmlFor="mob-char-role">{words.roleLabel}</label>
            <input
              id="mob-char-role"
              className="cs-mob-in"
              value={role}
              disabled={!editable || busy}
              onChange={(e) => setRole(e.target.value)}
              data-testid="mob-char-role"
            />
          </section>

          <section className="cs-mob-sec">
            <span className="cs-mob-label">{words.lookLabel}</span>
            <div className="cs-mob-chips">
              {SWATCHES.map((sw) => (
                <button
                  key={sw.id}
                  type="button"
                  className="cs-mob-chip"
                  aria-pressed={colour === sw.id}
                  disabled={!editable || busy}
                  onClick={() => setColour(sw.id)}
                >
                  {sw.id}
                </button>
              ))}
            </div>
            <div className="cs-mob-chips">
              {ACCESSORIES.map((acc) => (
                <button
                  key={acc}
                  type="button"
                  className="cs-mob-chip"
                  aria-pressed={accessory === acc}
                  disabled={!editable || busy}
                  onClick={() => setAccessory(acc)}
                >
                  {acc}
                </button>
              ))}
            </div>
          </section>

          <section className="cs-mob-sec">
            <label className="cs-mob-label" htmlFor="mob-char-persona">{words.personaLabel}</label>
            <textarea
              id="mob-char-persona"
              className="cs-mob-ta"
              value={persona}
              disabled={!editable || busy}
              onChange={(e) => setPersona(e.target.value)}
              data-testid="mob-char-persona"
            />
            <div className="cs-mob-chips">
              {ANSWER_TONES.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  className="cs-mob-chip"
                  aria-pressed={tone === opt}
                  disabled={!editable || busy}
                  onClick={() => setTone(opt)}
                >
                  {opt}
                </button>
              ))}
              {ANSWER_LENGTHS.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  className="cs-mob-chip"
                  aria-pressed={length === opt}
                  disabled={!editable || busy}
                  onClick={() => setLength(opt)}
                >
                  {opt}
                </button>
              ))}
            </div>
            <label className="cs-mob-label" htmlFor="mob-char-boundaries">{words.boundariesLabel}</label>
            <textarea
              id="mob-char-boundaries"
              className="cs-mob-ta"
              value={boundaries}
              disabled={!editable || busy}
              onChange={(e) => setBoundaries(e.target.value)}
            />
            {appliesWeak && (
              <p className="cs-mob-warn" role="alert" data-testid="mob-char-weakens-warn">
                {words.weakensWarning}
              </p>
            )}
          </section>

          <section className="cs-mob-sec">
            <span className="cs-mob-label">{words.startersLabel}</span>
            <div className="cs-mob-chips">
              {starterPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="cs-mob-chip"
                  disabled={!editable || busy}
                  onClick={() => setStarterPrompts((prev) => prev.filter((s) => s !== prompt))}
                >
                  {editable ? `${prompt} ×` : prompt}
                </button>
              ))}
            </div>
            {editable && starterPrompts.length < MAX_STARTERS && (
              <div className="cs-mob-row">
                <input
                  className="cs-mob-in"
                  value={starterDraft}
                  placeholder={words.starterPlaceholder}
                  disabled={busy}
                  onChange={(e) => setStarterDraft(e.target.value)}
                  data-testid="mob-char-starter-in"
                />
                <button
                  type="button"
                  className="cs-mob-btn"
                  disabled={!starterDraft.trim() || busy}
                  onClick={addStarter}
                  data-testid="mob-char-starter-add"
                >
                  {words.add}
                </button>
              </div>
            )}
          </section>

          <section className="cs-mob-sec">
            <span className="cs-mob-label">{words.skillsLabel}</span>
            <div className="cs-mob-chips">
              {skills.map((skill) => (
                <button
                  key={skill}
                  type="button"
                  className="cs-mob-chip"
                  disabled={!editable || busy}
                  onClick={() => setSkills((prev) => prev.filter((s) => s !== skill))}
                >
                  {editable ? `${skill} ×` : skill}
                </button>
              ))}
            </div>
            {editable && (
              <div className="cs-mob-row">
                <input
                  className="cs-mob-in"
                  value={skillDraft}
                  placeholder={words.skillPlaceholder}
                  disabled={busy}
                  onChange={(e) => setSkillDraft(e.target.value)}
                />
                <button
                  type="button"
                  className="cs-mob-btn"
                  disabled={!skillDraft.trim() || busy}
                  onClick={() => {
                    const v = skillDraft.trim();
                    if (v && !skills.some((s) => s.toLowerCase() === v.toLowerCase())) {
                      setSkills((prev) => [...prev, v]);
                    }
                    setSkillDraft("");
                  }}
                >
                  {words.add}
                </button>
              </div>
            )}
          </section>

          <section className="cs-mob-sec">
            <span className="cs-mob-label">{words.connectorsLabel}</span>
            <p className="cs-mob-hint">{words.connectorsHint}</p>
            <div className="cs-mob-chips">
              {connectors.map((c) => {
                const text = `${words.connectorKinds[c.kind]}: ${c.label || c.id}${c.readOnly ? ` (${words.connectorReadOnly})` : ""}`;
                return (
                  <button
                    key={`${c.kind}:${c.id}`}
                    type="button"
                    className="cs-mob-chip"
                    disabled={!editable || busy}
                    onClick={() => setConnectors((prev) => prev.filter((one) => !(one.kind === c.kind && one.id === c.id)))}
                    data-testid={`mob-char-conn-${c.kind}-${c.id}`}
                  >
                    {editable ? `${text} ×` : text}
                  </button>
                );
              })}
            </div>
            {editable && connectors.length < MAX_CONNECTORS && (
              <div className="cs-mob-sec">
                <div className="cs-mob-row">
                  <select
                    className="cs-mob-sel"
                    value={connKind}
                    disabled={busy}
                    aria-label={words.connectorsLabel}
                    onChange={(e) => setConnKind(e.target.value as CharacterConnectorKind)}
                    data-testid="mob-char-conn-kind"
                  >
                    {CHARACTER_CONNECTOR_KINDS.map((kind) => (
                      <option key={kind} value={kind}>
                        {words.connectorKinds[kind]}
                      </option>
                    ))}
                  </select>
                  <input
                    className="cs-mob-in"
                    value={connId}
                    placeholder={words.connectorIdPlaceholder}
                    disabled={busy}
                    onChange={(e) => setConnId(e.target.value)}
                    data-testid="mob-char-conn-id"
                  />
                </div>
                <div className="cs-mob-row">
                  <input
                    className="cs-mob-in"
                    value={connLabel}
                    placeholder={words.connectorLabelPlaceholder}
                    disabled={busy}
                    onChange={(e) => setConnLabel(e.target.value)}
                    data-testid="mob-char-conn-label"
                  />
                  <label className="cs-mob-check">
                    <input
                      type="checkbox"
                      className="cs-mob-checkbox"
                      checked={connReadOnly}
                      disabled={busy}
                      onChange={(e) => setConnReadOnly(e.target.checked)}
                      data-testid="mob-char-conn-readonly"
                    />
                    <span>{words.connectorReadOnly}</span>
                  </label>
                  <button
                    type="button"
                    className="cs-mob-btn"
                    disabled={!connId.trim() || busy}
                    onClick={addConnector}
                    data-testid="mob-char-conn-add"
                  >
                    {words.add}
                  </button>
                </div>
              </div>
            )}
          </section>

          <section className="cs-mob-sec">
            <span className="cs-mob-label">{words.safetyLabel}</span>
            <p className="cs-mob-hint">{words.safetyHint}</p>
            {(["externalWrites", "shellCommands", "spendMoney"] as const).map((field) => (
              <div key={field} className="cs-mob-chips">
                <span className="cs-mob-label">
                  {field === "externalWrites" ? words.externalWrites : field === "shellCommands" ? words.shellCommands : words.spendMoney}
                </span>
                {(["ask", "never"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className="cs-mob-chip"
                    aria-pressed={powers[field] === mode}
                    disabled={!editable || busy}
                    onClick={() => setPower(field, mode)}
                  >
                    {mode === "ask" ? words.askFirst : words.never}
                  </button>
                ))}
              </div>
            ))}
          </section>

          {error && (
            <p className="cs-mob-warn" role="alert" data-testid="mob-char-error">
              {error}
            </p>
          )}
        </div>

        <footer className="cs-mob-foot">
          {initial && editable && onDelete ? (
            <button
              type="button"
              className="cs-mob-btn cs-mob-btn-danger"
              disabled={busy}
              onClick={() => void handleDelete()}
              data-testid="mob-char-delete"
            >
              {words.remove}
            </button>
          ) : (
            <span />
          )}
          {editable && (
            <button
              type="button"
              className="cs-mob-btn cs-mob-btn-primary"
              disabled={!canSave}
              onClick={() => void handleSave()}
              data-testid="mob-char-save"
            >
              {initial ? words.save : words.saveAndChat}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
