// A member's face on the phone (item 322's `@manut/faces`, the same drawing the desktop shows): Manut's on its own page and
// its drawer row, and a member's beside its replies and its working line. The face is a picture beside the member's name,
// so it is hidden from screen readers.
import { face, type FaceLook, type FaceState } from "@manut/faces";
import "@manut/faces/faces.css";
import { useId, useMemo } from "react";

export function MemberFace({ member, state = "idle", size = 28 }: { member: string; state?: FaceState; size?: number }) {
  // Each face on the page names its own clip and gradients (FaceOptions.id), or a second face of the same look would draw
  // from the first's.
  const id = useId();
  const svg = useMemo(() => face(member, state, size, { id }), [member, state, size, id]);
  return (
    <span
      className="pf-face"
      style={{ width: size, height: size }}
      data-face={member}
      data-s={state}
      aria-hidden="true"
      // @manut/faces' own markup, as in the desktop's Avatar: its own constants and colours read as #rrggbb only, never
      // anything a chat says.
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

/** A custom character's face rendered from its validated `FaceLook` via `@manut/faces`. */
export function CharacterFace({ look, state = "idle", size = 28 }: { look: FaceLook; state?: FaceState; size?: number }) {
  const id = useId();
  const svg = useMemo(() => face(look, state, size, { id }), [look, state, size, id]);
  return (
    <span
      className="pf-face"
      style={{ width: size, height: size }}
      data-face="character"
      data-s={state}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
