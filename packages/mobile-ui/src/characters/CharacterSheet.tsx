import {
  ANSWER_LENGTHS,
  ANSWER_TONES,
  weakensApprovals,
  type AnswerLength,
  type AnswerTone,
} from "@manut/agent-prompts";
import {
  CHARACTER_PRESETS,
  draftFromPreset,
  validateCharacter,
  type CharacterConnectorRef,
  type CharacterPowerMode,
  type CharacterPowers,
  type CharacterProfile,
} from "@manut/character-agents";
import { ACCESSORIES, SWATCHES, type Accessory, type SwatchId } from "@manut/faces";
import { useState } from "react";
import "./characters.css";

export interface CharacterSheetProps {
  initial?: CharacterProfile | null;
  editable?: boolean;
  onClose: () => void;
  onSave: (character: CharacterProfile) => void | Promise<void>;
  onDelete?: (id: string) => void | Promise<void>;
}

/** Responsive sheet for creating, viewing, or editing a workspace character on Web `/app/` and Phone. */
export function CharacterSheet({
  initial = null,
  editable = true,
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
  const [skills, setSkills] = useState<string[]>(seed.skills);
  const [skillDraft, setSkillDraft] = useState("");
  const [connectors] = useState<CharacterConnectorRef[]>(seed.connectors);
  const [powers, setPowers] = useState<CharacterPowers>(seed.powers);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const appliesWeak =
    weakensApprovals(name) ||
    weakensApprovals(role) ||
    weakensApprovals(persona) ||
    weakensApprovals(boundaries) ||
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
    setSkills([...p.skills]);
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
        starterPrompts: seed.starterPrompts,
      },
      skills,
      connectors,
      powers,
      ...(presetId ? { presetId } : {}),
    });
    if (!checked.ok) {
      setError(
        checked.reason === "weakens_approvals"
          ? "Please keep approvals turned on."
          : "Please check the name, role, and instructions.",
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave(checked.character);
    } finally {
      setBusy(false);
    }
  };

  const canSave = editable && !busy && !appliesWeak && name.trim().length > 0 && role.trim().length > 0;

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
            {!editable ? "Character details" : initial ? "Edit character" : "New character"}
          </h2>
          <button type="button" className="cs-mob-btn" onClick={onClose} disabled={busy} data-testid="mob-char-close">
            Close
          </button>
        </header>

        <div className="cs-mob-body">
          {!editable && (
            <p className="cs-mob-hint" role="status" data-testid="mob-char-readonly">
              Only the owner can edit characters in this workspace.
            </p>
          )}

          {!initial && editable && (
            <section className="cs-mob-sec">
              <span className="cs-mob-label">Start from a preset</span>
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
                    {p.name || "Blank"}
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="cs-mob-sec">
            <label className="cs-mob-label" htmlFor="mob-char-name">Name</label>
            <input
              id="mob-char-name"
              className="cs-mob-in"
              value={name}
              disabled={!editable || busy}
              onChange={(e) => setName(e.target.value)}
              data-testid="mob-char-name"
            />
            <label className="cs-mob-label" htmlFor="mob-char-role">Role</label>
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
            <span className="cs-mob-label">Look</span>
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
            <label className="cs-mob-label" htmlFor="mob-char-persona">Style and instructions</label>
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
            <label className="cs-mob-label" htmlFor="mob-char-boundaries">Boundaries</label>
            <textarea
              id="mob-char-boundaries"
              className="cs-mob-ta"
              value={boundaries}
              disabled={!editable || busy}
              onChange={(e) => setBoundaries(e.target.value)}
            />
            {appliesWeak && (
              <p className="cs-mob-warn" role="alert" data-testid="mob-char-weakens-warn">
                Please keep approvals turned on and remove text that skips asking first.
              </p>
            )}
          </section>

          <section className="cs-mob-sec">
            <span className="cs-mob-label">Skills</span>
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
              <div className="cp-item-wrap">
                <input
                  className="cs-mob-in"
                  value={skillDraft}
                  placeholder="Add skill"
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
                  Add
                </button>
              </div>
            )}
          </section>

          <section className="cs-mob-sec">
            <span className="cs-mob-label">Safety rules</span>
            <p className="cs-mob-hint">Every character asks before acting outside this app.</p>
            {(["externalWrites", "shellCommands", "spendMoney"] as const).map((field) => (
              <div key={field} className="cs-mob-chips">
                <span className="cs-mob-label">
                  {field === "externalWrites" ? "External writes" : field === "shellCommands" ? "Commands & files" : "Payments"}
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
                    {mode === "ask" ? "Ask first" : "Never"}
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
              onClick={() => {
                setBusy(true);
                void Promise.resolve(onDelete(initial.id)).finally(() => setBusy(false));
              }}
              data-testid="mob-char-delete"
            >
              Remove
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
              {initial ? "Save" : "Save & chat"}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
