import type { CharacterProfile } from "@manut/character-agents";
import { MemberFace } from "../frame/Face";
import "./characters.css";

export interface CharacterPickerProps {
  characters: readonly CharacterProfile[];
  activeId: string | null;
  onSelect: (id: string | null) => void;
  onAdd?: () => void;
  onEdit?: (character: CharacterProfile) => void;
  variant?: "drawer" | "pills";
  title?: string;
  addLabel?: string;
  editLabel?: string;
  defaultLabel?: string;
}

/** Compact character picker used in ShellDrawer (vertical list) or Home/Chat headers (horizontal pills). */
export function CharacterPicker({
  characters,
  activeId,
  onSelect,
  onAdd,
  onEdit,
  variant = "drawer",
  title = "Characters",
  addLabel = "+",
  editLabel = "Edit",
  defaultLabel = "Manut",
}: CharacterPickerProps) {
  if (characters.length === 0 && !onAdd) return null;

  if (variant === "pills") {
    return (
      <div className="cp-wrap" data-testid="char-picker-pills">
        <div className="cp-row">
          <button
            type="button"
            className="cp-pill"
            aria-pressed={activeId === null}
            onClick={() => onSelect(null)}
            data-testid="char-pill-default"
          >
            <span>{defaultLabel}</span>
          </button>
          {characters.map((c) => (
            <button
              key={c.id}
              type="button"
              className="cp-pill"
              aria-pressed={activeId === c.id}
              onClick={() => onSelect(c.id)}
              data-testid={`char-pill-${c.id}`}
            >
              <MemberFace member={c.id} size={20} />
              <span>{c.name}</span>
            </button>
          ))}
          {onAdd && (
            <button
              type="button"
              className="cp-add"
              aria-label={addLabel}
              onClick={onAdd}
              data-testid="char-picker-add"
            >
              {addLabel}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <section className="cp-wrap" aria-label={title} data-testid="char-picker-drawer">
      <div className="cp-head">
        <span className="cp-title">{title}</span>
        {onAdd && (
          <button
            type="button"
            className="cp-add"
            aria-label={addLabel}
            onClick={onAdd}
            data-testid="char-picker-add"
          >
            {addLabel}
          </button>
        )}
      </div>
      {characters.length > 0 && (
        <ul className="cp-list">
          {characters.map((c) => (
            <li key={c.id} className="cp-item-wrap">
              <button
                type="button"
                className="cp-item"
                aria-current={activeId === c.id ? "true" : undefined}
                onClick={() => onSelect(c.id)}
                data-testid={`char-drawer-${c.id}`}
              >
                <MemberFace member={c.id} size={24} />
                <span className="cp-item-name">{c.name}</span>
              </button>
              {onEdit && (
                <button
                  type="button"
                  className="cp-edit"
                  onClick={() => onEdit(c)}
                  data-testid={`char-drawer-edit-${c.id}`}
                >
                  {editLabel}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
