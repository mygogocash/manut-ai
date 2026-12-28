// The text being typed in a chat box, for the controls in the box's own row (item 132). The box (chat/parts/Composer.tsx)
// keeps its draft to itself; the effort card's Ultrathink row is the one control that writes into it, and it does so
// here rather than through a prop on every caller, since the controls are handed to the box from three places (a coding
// chat, Buddy's chat and its threads). Outside a box there is no draft, and a control that needs one shows nothing.
// The box's red line is reached the same way (item 382d): a control whose menu closes as it is used (the approval level) has nowhere of
// its own to say that a choice was not taken.
import { createContext, useContext } from "react";

export interface BoxDraft {
  /** The text as it stands. */
  text: string;
  /** Puts `next` in its place, as a person's own edit (the box's prompt history walk ends there). */
  set(next: string): void;
  /** Says in the box's red line why a choice made in this row was not taken; null takes it back. It stands in front of what went wrong
   *  before it, and goes as the person types or sends, or when something newer goes wrong. */
  refused(why: string | null): void;
}

export const BoxDraftContext = createContext<BoxDraft | null>(null);

/** The draft of the box this control sits in, or null outside one. */
export const useBoxDraft = (): BoxDraft | null => useContext(BoxDraftContext);
