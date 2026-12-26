// A member named in a sentence, with their face before the name: in Home's sentence (item 382a) and in the line where a chat's request was given
// out (item 383c3a). The face and the first word of the name are one thing, which no line of the text is to part.
import type { FaceState } from "@manut/faces";
import { Avatar } from "../ui";
import { MAX_MEMBER_NAME } from "./addMemberRules";

/** The word of a name that stays on the line of the face before it, and the rest of the name. A first word longer than a name the app takes
 *  is not held: it would stand out of a narrow column. */
function held(name: string): readonly [string, string] {
  const [word] = name.split(/\s/, 1);
  return [...word].length > MAX_MEMBER_NAME ? ["", name] : [word, name.slice(word.length)];
}

/** `className` sets the face in the text, by the page's own type, and keeps the two on one line (`white-space: nowrap`) wherever a line of that
 *  text could end between them. */
export function FaceName({ id, name, size, state, className }: { id: string; name: string; size: number; state?: FaceState; className: string }) {
  const [word, rest] = held(name);
  return (
    <>
      <span className={className}>
        <Avatar bot={id} size={size} state={state} />
        {word}
      </span>
      {rest}
    </>
  );
}
