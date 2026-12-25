// The chat's floating title (item 338): no bar, only what names the chat at the top centre, over the scroll-under blur
// (shell.css `.ps-blur`). The companion, the Manut tab's one conversation, shows Manut's face in a rounded square (an AI
// member's face, `@manut/faces` MANUT_LOOK; people are circles) with a "Manut" pill under it; a task chat shows its own title
// in the pill. It sits in the shell's heading, so a screen reader says the pill's words and the face, a picture beside
// them, is hidden.
import type { FaceLook } from "@manut/faces";
import { CharacterFace, MemberFace } from "../frame/Face";
import "./chat.css";

export function ChatTitle({ companion, name, title, character }: {
  /** The Manut tab's conversation: Manut's face and name (or the active character's). */
  companion: boolean;
  /** Manut's name, in the host's words. */
  name: string;
  /** A task chat's own title. */
  title: string;
  /** Active character profile to show when `companion` is true. */
  character?: { readonly name: string; readonly look: FaceLook } | null;
}) {
  return (
    <span className="pc-head" data-companion={companion || undefined}>
      {companion && (
        <span className="pc-head-face" data-testid="chat-face">
          {character ? <CharacterFace look={character.look} size={36} /> : <MemberFace member="manut" size={36} />}
        </span>
      )}
      <span className="pc-head-pill">{companion ? (character ? character.name : name) : title}</span>
    </span>
  );
}
