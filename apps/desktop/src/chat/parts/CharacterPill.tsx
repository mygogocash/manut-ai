// The character Manut talks as (runtime/characters.ts), beside the name of the chat: their face and name, and a card that says what they are
// good at. In Manut's main chat it tracks the workspace's active character; in an own chat (`chatKey`, item 383m) it shows that chat's own
// bound character so reopening or restarting keeps it instead of resetting to the default.
import { useCallback, useRef, useState } from "react";
import { lookOf } from "@manut/faces";
import { t } from "../../i18n";
import { requestOpenStudio, useChatCharacter, type CharacterProfile } from "../../runtime/characters";
import { useStore } from "../../state/store";
import { DrawnFace, Popover } from "../../ui";

/** One heading of the card and the line under it. */
function Said({ of, children }: { of: string; children: string }) {
  return (
    <div className="head-char-pop-sec">
      <div className="head-char-pop-k">{of}</div>
      <div className="head-char-pop-v">{children}</div>
    </div>
  );
}

export function CharacterPill({ chatKey }: { chatKey?: string } = {}) {
  const character = useChatCharacter(useStore().shops.current ?? "", chatKey);
  // keyed by the character, so a card left open for one is never open for the next
  return character ? <Pill key={character.id} character={character} /> : null;
}

function Pill({ character }: { character: CharacterProfile }) {
  const s = useStore();
  const [open, setOpen] = useState(false);
  const pill = useRef<HTMLButtonElement>(null);
  // Escape gives the focus back to the pill; a press elsewhere leaves it where the person put it
  const close = useCallback((why: "escape" | "outside") => {
    setOpen(false);
    if (why === "escape") pill.current?.focus();
  }, []);
  return (
    <span className="head-char-wrap">
      <button
        ref={pill}
        type="button"
        className="head-char-pill"
        title={character.name}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        data-testid="head-char-badge"
      >
        <DrawnFace look={lookOf(character.look)} size={18} label="" />
        <span className="head-char-n">{character.name}</span>
      </button>
      <Popover open={open} onClose={close} align="left" fit width={264} label={t("char.inspectorTitle")} className="head-char-pop" testId="char-inspector">
        <div className="head-char-pop-h">
          <DrawnFace look={lookOf(character.look)} size={28} label={character.name} />
          <div>
            <div className="head-char-pop-n">{character.name}</div>
            <div className="head-char-pop-r">{character.role}</div>
          </div>
        </div>
        {character.skills.length > 0 && <Said of={t("char.inspectorSkills")}>{character.skills.join(", ")}</Said>}
        {character.connectors.length > 0 && <Said of={t("char.inspectorConnectors")}>{character.connectors.map((c) => c.label).join(", ")}</Said>}
        <Said of={t("char.inspectorSafety")}>{t("char.powersNote")}</Said>
        <div className="head-char-pop-acts">
          <button
            type="button"
            className="btn"
            onClick={() => {
              setOpen(false);
              requestOpenStudio(character.id);
              s.openPage("team");
            }}
            data-testid="char-inspector-edit"
          >
            {t("char.inspectorEdit")}
          </button>
        </div>
      </Popover>
    </span>
  );
}
