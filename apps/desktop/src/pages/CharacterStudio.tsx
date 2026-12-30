// Character Studio dialog (Wave 8): configure a custom character's Preset, Name, Role, Look (@manut/faces),
// Soul (persona, tone, length, boundaries, starter prompts), Skills, Connector references (never secrets), and
// strict "ask" / "never" safety rules. Helpers view the same studio read-only.
import {
  ANSWER_LENGTHS,
  ANSWER_TONES,
  instructionCharCount,
  weakensApprovals,
  type AnswerLength,
  type AnswerTone,
} from "@manut/agent-prompts";
import {
  CHARACTER_CONNECTOR_KINDS,
  MAX_CHARACTER_BOUNDARIES_CHARS,
  MAX_CHARACTER_CONNECTORS,
  MAX_CHARACTER_NAME_CHARS,
  MAX_CHARACTER_ROLE_CHARS,
  MAX_CHARACTER_SKILLS,
  MAX_CHARACTER_SOUL_CHARS,
  MAX_CHARACTER_STARTER_PROMPTS,
  type CharacterConnectorKind,
  type CharacterConnectorRef,
  type CharacterPowerMode,
  type CharacterPowers,
} from "@manut/character-agents";
import { ACCESSORIES, SWATCHES, lookOf, type Accessory, type SwatchId } from "@manut/faces";
import { Button } from "@manut/ui-kit";
import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t, type Key } from "../i18n";
import {
  CHARACTER_PRESETS,
  deleteCharacter,
  draftFromPreset,
  saveCharacter,
  type CharacterProfile,
} from "../runtime/characters";
import { DrawnFace } from "../ui";
import { useDialogFocus } from "../ui/ConfirmDialog";
import { Icon } from "../ui/icons";
import "./characterStudio.css";

export interface CharacterStudioProps {
  shopId: string;
  initial?: CharacterProfile | null;
  editable?: boolean;
  onClose: () => void;
  onSaved: (character: CharacterProfile) => void;
  onDeleted?: (id: string) => void;
}

const PRESET_KEY: Readonly<Record<string, Key>> = {
  sales_closer: "char.preset.sales_closer",
  content_creator: "char.preset.content_creator",
  bookkeeper: "char.preset.bookkeeper",
  research_analyst: "char.preset.research_analyst",
  code_engineer: "char.preset.code_engineer",
  customer_support: "char.preset.customer_support",
  blank: "char.preset.blank",
};

const TONE_KEY: Readonly<Record<AnswerTone, Key>> = {
  friendly: "char.tone.friendly",
  plain: "char.tone.plain",
  formal: "char.tone.formal",
};

const LENGTH_KEY: Readonly<Record<AnswerLength, Key>> = {
  short: "char.length.short",
  normal: "char.length.normal",
  detailed: "char.length.detailed",
};

const SWATCH_KEY: Readonly<Record<SwatchId, Key>> = {
  peach: "face.colour.peach",
  sky: "face.colour.sky",
  mint: "face.colour.mint",
  lilac: "face.colour.lilac",
  butter: "face.colour.butter",
  rose: "face.colour.rose",
  aqua: "face.colour.aqua",
};

const ACC_KEY: Readonly<Record<Accessory, Key>> = {
  none: "face.acc.none",
  headset: "face.acc.headset",
  cap: "face.acc.cap",
  glasses: "face.acc.glasses",
  beret: "face.acc.beret",
  coin: "face.acc.coin",
  flower: "face.acc.flower",
  bowtie: "face.acc.bowtie",
};

const CONN_KEY: Readonly<Record<CharacterConnectorKind, Key>> = {
  mcp: "char.connectorKind.mcp",
  vault: "char.connectorKind.vault",
  channel: "char.connectorKind.channel",
  folder: "char.connectorKind.folder",
};

export function CharacterStudio(props: CharacterStudioProps) {
  return createPortal(<CharacterStudioCard {...props} />, document.body);
}

export function CharacterStudioCard({
  shopId,
  initial = null,
  editable = true,
  onClose,
  onSaved,
  onDeleted,
}: CharacterStudioProps) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  const seed = initial
    ? {
        name: initial.name,
        role: initial.role,
        look: { ...initial.look },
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
          look: { ...p.look },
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
  const [colour, setColour] = useState<SwatchId>(seed.look.colour);
  const [accessory, setAccessory] = useState<Accessory>(seed.look.accessory);
  const [persona, setPersona] = useState(seed.persona);
  const [tone, setTone] = useState<AnswerTone>(seed.tone);
  const [length, setLength] = useState<AnswerLength>(seed.length);
  const [boundaries, setBoundaries] = useState(seed.boundaries);
  const [starterPrompts, setStarterPrompts] = useState<string[]>(seed.starterPrompts);
  const [starterDraft, setStarterDraft] = useState("");
  const [skills, setSkills] = useState<string[]>(seed.skills);
  const [skillDraft, setSkillDraft] = useState("");
  const [connectors, setConnectors] = useState<CharacterConnectorRef[]>(seed.connectors);
  const [connKind, setConnKind] = useState<CharacterConnectorKind>("channel");
  const [connId, setConnId] = useState("");
  const [connLabel, setConnLabel] = useState("");
  const [connReadOnly, setConnReadOnly] = useState(true);
  const [powers, setPowers] = useState<CharacterPowers>(seed.powers);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useDialogFocus(box, nameRef, () => {
    if (!busy) onClose();
  });

  const appliesWeak =
    weakensApprovals(name) ||
    weakensApprovals(role) ||
    weakensApprovals(persona) ||
    weakensApprovals(boundaries) ||
    skills.some((s) => weakensApprovals(s)) ||
    starterPrompts.some((s) => weakensApprovals(s));

  const personaCount = instructionCharCount(persona);
  const boundariesCount = instructionCharCount(boundaries);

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
    setSkills([...p.skills]);
    setPowers({
      externalWrites: p.powers?.externalWrites ?? "ask",
      shellCommands: p.powers?.shellCommands ?? "never",
      spendMoney: p.powers?.spendMoney ?? "never",
    });
    setError(null);
  };

  const addSkill = () => {
    const value = skillDraft.trim();
    if (!value || skills.length >= MAX_CHARACTER_SKILLS) return;
    if (!skills.some((s) => s.toLowerCase() === value.toLowerCase())) {
      setSkills((prev) => [...prev, value]);
    }
    setSkillDraft("");
  };

  const addStarter = () => {
    const value = starterDraft.trim();
    if (!value || starterPrompts.length >= MAX_CHARACTER_STARTER_PROMPTS) return;
    setStarterPrompts((prev) => [...prev, value]);
    setStarterDraft("");
  };

  const addConnector = () => {
    const id = connId.trim();
    const label = connLabel.trim();
    if (!id || !label || connectors.length >= MAX_CHARACTER_CONNECTORS) return;
    setConnectors((prev) => [
      ...prev.filter((c) => !(c.kind === connKind && c.id === id)),
      { id, kind: connKind, label, readOnly: connReadOnly },
    ]);
    setConnId("");
    setConnLabel("");
  };

  const setPower = (field: keyof CharacterPowers, mode: CharacterPowerMode) => {
    setPowers((prev) => ({ ...prev, [field]: mode }));
  };

  const handleSave = async () => {
    if (!editable || busy || appliesWeak) return;
    setBusy(true);
    setError(null);
    try {
      const res = await saveCharacter(shopId, {
        ...(initial ? { id: initial.id } : {}),
        name,
        role,
        look: {
          colour,
          accessory,
          ...(initial?.look.head ? { head: initial.look.head } : {}),
          ...(initial?.look.plain !== undefined ? { plain: initial.look.plain } : {}),
        },
        soul: { persona, tone, length, boundaries, starterPrompts },
        skills,
        connectors,
        powers,
        ...(initial?.jobKind ? { jobKind: initial.jobKind } : {}),
        ...(initial?.sentence ? { sentence: initial.sentence } : {}),
        ...(initial?.neverPowers ? { neverPowers: initial.neverPowers } : {}),
        ...(presetId ? { presetId } : {}),
      });
      if (!res.ok) {
        setError(res.reason === "weakens_approvals" ? t("char.weakensWarning") : t("char.saveError"));
        return;
      }
      onSaved(res.character);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!initial || !editable || busy) return;
    setBusy(true);
    try {
      await deleteCharacter(shopId, initial.id);
      onDeleted?.(initial.id);
    } finally {
      setBusy(false);
    }
  };

  const canSave = editable && !busy && !appliesWeak && name.trim().length > 0 && role.trim().length > 0;
  const heading = !editable ? t("char.view") : initial ? t("char.edit") : t("char.new");

  return (
    <div className="cs-back" role="presentation" onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div
        ref={box}
        className="cs-dlg"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="char-studio"
      >
        <header className="cs-head">
          <h2 id={titleId} className="cs-title">{heading}</h2>
          <Button kind="icon" label={t("char.close")} onClick={onClose} disabled={busy} testId="char-close">
            <Icon name="x" />
          </Button>
        </header>

        <div className="cs-scroll">
          {!editable && (
            <p className="cs-readonly" role="status" data-testid="char-readonly">{t("char.readOnly")}</p>
          )}

          {!initial && editable && (
            <section className="cs-sec">
              <h3 className="cs-sec-h">{t("char.presets")}</h3>
              <div className="cs-presets">
                {CHARACTER_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="cs-preset"
                    aria-pressed={presetId === p.id}
                    onClick={() => pickPreset(p.id)}
                    data-testid={`char-preset-${p.id}`}
                  >
                    <DrawnFace look={lookOf(p.look)} size={32} label="" />
                    <span>{t(PRESET_KEY[p.id] ?? "char.preset.blank")}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="cs-sec">
            <h3 className="cs-sec-h">{t("char.identity")}</h3>
            <div className="cs-identity">
              <DrawnFace look={lookOf({ colour, accessory })} size={88} label={name || t("char.selector")} />
              <div className="cs-fields">
                <label className="cs-label">
                  <span>{t("char.name")}</span>
                  <input
                    ref={nameRef}
                    className="cs-input"
                    value={name}
                    maxLength={MAX_CHARACTER_NAME_CHARS}
                    disabled={!editable || busy}
                    placeholder={t("char.namePlaceholder")}
                    onChange={(e) => setName(e.target.value)}
                    data-testid="char-name"
                  />
                </label>
                <label className="cs-label">
                  <span>{t("char.role")}</span>
                  <input
                    className="cs-input"
                    value={role}
                    maxLength={MAX_CHARACTER_ROLE_CHARS}
                    disabled={!editable || busy}
                    placeholder={t("char.rolePlaceholder")}
                    onChange={(e) => setRole(e.target.value)}
                    data-testid="char-role"
                  />
                </label>
              </div>
            </div>
            <div className="cs-label">
              <span>{t("char.colour")}</span>
              <div className="cs-swatches">
                {SWATCHES.map((sw) => (
                  <button
                    key={sw.id}
                    type="button"
                    className="cs-chip-btn"
                    aria-pressed={colour === sw.id}
                    disabled={!editable || busy}
                    onClick={() => setColour(sw.id)}
                  >
                    {t(SWATCH_KEY[sw.id])}
                  </button>
                ))}
              </div>
            </div>
            <div className="cs-label">
              <span>{t("char.accessory")}</span>
              <div className="cs-swatches">
                {ACCESSORIES.map((acc) => (
                  <button
                    key={acc}
                    type="button"
                    className="cs-chip-btn"
                    aria-pressed={accessory === acc}
                    disabled={!editable || busy}
                    onClick={() => setAccessory(acc)}
                  >
                    {t(ACC_KEY[acc])}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="cs-sec">
            <h3 className="cs-sec-h">{t("char.soul")}</h3>
            <label className="cs-label">
              <span>{t("char.persona")}</span>
              <textarea
                className="cs-textarea"
                value={persona}
                disabled={!editable || busy}
                placeholder={t("char.personaPlaceholder")}
                onChange={(e) => setPersona(e.target.value)}
                data-testid="char-persona"
              />
              <span className="cs-counter">{t("char.count", { used: personaCount, max: MAX_CHARACTER_SOUL_CHARS })}</span>
            </label>
            <div className="cs-row">
              <div className="cs-label">
                <span>{t("char.tone")}</span>
                <div className="cs-row">
                  {ANSWER_TONES.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      className="cs-chip-btn"
                      aria-pressed={tone === opt}
                      disabled={!editable || busy}
                      onClick={() => setTone(opt)}
                    >
                      {t(TONE_KEY[opt])}
                    </button>
                  ))}
                </div>
              </div>
              <div className="cs-label">
                <span>{t("char.length")}</span>
                <div className="cs-row">
                  {ANSWER_LENGTHS.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      className="cs-chip-btn"
                      aria-pressed={length === opt}
                      disabled={!editable || busy}
                      onClick={() => setLength(opt)}
                    >
                      {t(LENGTH_KEY[opt])}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <label className="cs-label">
              <span>{t("char.boundaries")}</span>
              <textarea
                className="cs-textarea"
                value={boundaries}
                disabled={!editable || busy}
                placeholder={t("char.boundariesPlaceholder")}
                onChange={(e) => setBoundaries(e.target.value)}
                data-testid="char-boundaries"
              />
              <span className="cs-counter">{t("char.count", { used: boundariesCount, max: MAX_CHARACTER_BOUNDARIES_CHARS })}</span>
            </label>
            <div className="cs-label">
              <span>{t("char.starters")}</span>
              {starterPrompts.length > 0 && (
                <ul className="cs-chips">
                  {starterPrompts.map((item, idx) => (
                    <li key={`${item}-${idx}`} className="cs-chip">
                      <span>{item}</span>
                      {editable && (
                        <button
                          type="button"
                          className="cs-chip-x"
                          aria-label={t("char.remove")}
                          onClick={() => setStarterPrompts((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          ×
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {editable && starterPrompts.length < MAX_CHARACTER_STARTER_PROMPTS && (
                <div className="cs-add-row">
                  <input
                    className="cs-input"
                    value={starterDraft}
                    placeholder={t("char.starterPlaceholder")}
                    disabled={busy}
                    onChange={(e) => setStarterDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addStarter();
                      }
                    }}
                  />
                  <Button kind="secondary" onClick={addStarter} disabled={!starterDraft.trim()}>
                    {t("char.addStarter")}
                  </Button>
                </div>
              )}
            </div>
            {appliesWeak && (
              <p className="cs-warn" role="alert" data-testid="char-weakens-warn">{t("char.weakensWarning")}</p>
            )}
          </section>

          <section className="cs-sec">
            <h3 className="cs-sec-h">{t("char.skills")}</h3>
            {skills.length === 0 ? (
              <p className="cs-hint">{t("char.skillsEmpty")}</p>
            ) : (
              <ul className="cs-chips">
                {skills.map((skill) => (
                  <li key={skill} className="cs-chip">
                    <span>{skill}</span>
                    {editable && (
                      <button
                        type="button"
                        className="cs-chip-x"
                        aria-label={t("char.remove")}
                        onClick={() => setSkills((prev) => prev.filter((s) => s !== skill))}
                      >
                        ×
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {editable && skills.length < MAX_CHARACTER_SKILLS && (
              <div className="cs-add-row">
                <input
                  className="cs-input"
                  value={skillDraft}
                  placeholder={t("char.skillPlaceholder")}
                  disabled={busy}
                  onChange={(e) => setSkillDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addSkill();
                    }
                  }}
                  data-testid="char-skill-input"
                />
                <Button kind="secondary" onClick={addSkill} disabled={!skillDraft.trim()} testId="char-skill-add">
                  {t("char.addSkill")}
                </Button>
              </div>
            )}
          </section>

          <section className="cs-sec">
            <h3 className="cs-sec-h">{t("char.connectors")}</h3>
            <p className="cs-hint">{t("char.connectorsHint")}</p>
            {connectors.length === 0 ? (
              <p className="cs-hint">{t("char.connectorsEmpty")}</p>
            ) : (
              <ul className="cs-chips">
                {connectors.map((conn) => (
                  <li key={`${conn.kind}:${conn.id}`} className="cs-chip">
                    <span>{`${t(CONN_KEY[conn.kind])}: ${conn.label} (${conn.id})`}</span>
                    {editable && (
                      <button
                        type="button"
                        className="cs-chip-x"
                        aria-label={t("char.remove")}
                        onClick={() =>
                          setConnectors((prev) => prev.filter((c) => !(c.kind === conn.kind && c.id === conn.id)))
                        }
                      >
                        ×
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {editable && connectors.length < MAX_CHARACTER_CONNECTORS && (
              <div className="cs-conn-row">
                <select
                  className="cs-select"
                  value={connKind}
                  disabled={busy}
                  aria-label={t("char.connectors")}
                  onChange={(e) => setConnKind(e.target.value as CharacterConnectorKind)}
                >
                  {CHARACTER_CONNECTOR_KINDS.map((k) => (
                    <option key={k} value={k}>{t(CONN_KEY[k])}</option>
                  ))}
                </select>
                <input
                  className="cs-input"
                  value={connId}
                  disabled={busy}
                  placeholder={t("char.connectorIdPlaceholder")}
                  onChange={(e) => setConnId(e.target.value)}
                  data-testid="char-conn-id"
                />
                <input
                  className="cs-input"
                  value={connLabel}
                  disabled={busy}
                  placeholder={t("char.connectorLabelPlaceholder")}
                  onChange={(e) => setConnLabel(e.target.value)}
                  data-testid="char-conn-label"
                />
                <label className="cs-check">
                  <input
                    type="checkbox"
                    checked={connReadOnly}
                    disabled={busy}
                    onChange={(e) => setConnReadOnly(e.target.checked)}
                  />
                  <span>{t("char.connectorReadOnly")}</span>
                </label>
                <Button kind="secondary" onClick={addConnector} disabled={!connId.trim() || !connLabel.trim()} testId="char-conn-add">
                  {t("char.addConnector")}
                </Button>
              </div>
            )}
          </section>

          <section className="cs-sec">
            <h3 className="cs-sec-h">{t("char.powers")}</h3>
            <p className="cs-hint">{t("char.powersNote")}</p>
            <div className="cs-power-grid">
              {(["externalWrites", "shellCommands", "spendMoney"] as const).map((field) => (
                <div key={field} className="cs-power-row">
                  <span>{t(`char.power.${field}` as Key)}</span>
                  <div className="cs-row">
                    {(["ask", "never"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        className="cs-chip-btn"
                        aria-pressed={powers[field] === mode}
                        disabled={!editable || busy}
                        onClick={() => setPower(field, mode)}
                      >
                        {t(mode === "ask" ? "char.power.ask" : "char.power.never")}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {error && <p className="cs-err" role="alert" data-testid="char-error">{error}</p>}
        </div>

        <footer className="cs-foot">
          {initial && editable && (
            <Button kind="danger" onClick={() => void handleDelete()} disabled={busy} testId="char-delete">
              {t("char.delete")}
            </Button>
          )}
          <div className="cs-foot-end">
            <Button kind="secondary" onClick={onClose} disabled={busy} testId="char-cancel">
              {t("char.cancel")}
            </Button>
            {editable && (
              <Button kind="primary" onClick={() => void handleSave()} disabled={!canSave} testId="char-save">
                {initial ? t("char.saveChanges") : t("char.save")}
              </Button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
