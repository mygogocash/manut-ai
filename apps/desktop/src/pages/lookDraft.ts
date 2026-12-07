// The look editor's rules (item 322; the redesign's team flow, "Change a member's look and name"): what it opens on, what the
// person has changed, why Save cannot be pressed, and the words that describe the face it draws. LookEditor.tsx draws them.
import type { Accessory, FacePick, SwatchId } from "@manut/faces";
import { lang, t, type Key } from "../i18n";
import type { Actions } from "../state/store";

/** What the editor holds while the person chooses: a colour of the set, a thing to wear and the name shown. */
export interface LookDraft {
  readonly colour: SwatchId;
  readonly accessory: Accessory;
  readonly name: string;
}

export function draftOf(pick: FacePick, name: string): LookDraft {
  return { colour: pick.colour, accessory: pick.accessory, name };
}

/** A name as the runtime keeps it: its spaces squeezed to one and none at the ends (runtime/mock/host.ts `bots.rename`). */
export const cleanName = (name: string) => name.split(/\s+/).filter(Boolean).join(" ");

/** Whether what the face wears changed: its colour or its thing. */
export const lookChanged = (from: LookDraft, to: LookDraft) => from.colour !== to.colour || from.accessory !== to.accessory;

/** Whether the name changed, as the runtime would keep it: a space more at the end is no change. */
export const nameChanged = (from: LookDraft, to: LookDraft) => cleanName(from.name) !== cleanName(to.name);

export const changed = (from: LookDraft, to: LookDraft) => lookChanged(from, to) || nameChanged(from, to);

/** What a Save does: the name to rename the member to (as the runtime keeps it; empty gives back its own), when the name
 *  changed and the runtime renames members, and whether to keep the look. Where the runtime cannot rename
 *  (`can("rename")`; every runtime can since item 238h) the editor shows the name read-only, so a Save there keeps the look alone and never fails on a
 *  name the runtime was never going to take. */
export function savePlan(from: LookDraft, to: LookDraft, renames: boolean): { rename: string | null; look: boolean } {
  return { rename: renames && nameChanged(from, to) ? cleanName(to.name) : null, look: lookChanged(from, to) };
}

/** A Save's steps, in order: the rename through the runtime first (the one step that can fail, and when it does nothing
 *  is kept, the error going to the editor), then the look, kept for `team`, the team the editor opened on (runtime/index.ts
 *  `teamKey`). The shop being viewed can change while the editor is open, or while the rename is on its way (a shop the
 *  person's place in ended, read from the runtime), and the look the person chose belongs to the member they chose it for,
 *  not to the same id in whichever shop is shown when the rename answers. */
export async function commitLook(
  store: Pick<Actions, "renameBot" | "setFaceLook">,
  member: string,
  team: string,
  draft: LookDraft,
  plan: { rename: string | null; look: boolean },
): Promise<void> {
  if (plan.rename !== null) await store.renameBot(member, plan.rename);
  if (plan.look) store.setFaceLook(member, { colour: draft.colour, accessory: draft.accessory }, team);
}

/** Why the editor cannot save, or null when it can. Manut's own face is the logo and cannot be changed; a helper does not
 *  change the owner's team; and while the app is not connected Save waits, as the flow asks, though the look itself is kept
 *  on this computer: a change of name has to reach the runtime, and the look will travel with the team when it is synced. */
export type SaveBlock = "manut" | "helper" | "offline" | null;

export function saveBlock(o: { manut: boolean; helper: boolean; online: boolean }): SaveBlock {
  if (o.manut) return "manut";
  if (o.helper) return "helper";
  return o.online ? null : "offline";
}

/** Whether a block leaves the choices open: offline the person may still try a look (only Save waits), but Manut's face and
 *  a helper's view are shown as they are, with nothing to choose. */
export const choicesOpen = (b: SaveBlock) => b === null || b === "offline";

/** The words a screen reader reads for the face drawn: "Mali, peach, with a headset", or "Mali, peach" wearing nothing. The
 *  colour is the swatch's own name, set in the sentence's case. `fallback` names a member whose name field is empty, which
 *  the runtime reads as its default name. */
export function lookWords(d: LookDraft, fallback: string): string {
  const name = cleanName(d.name) || fallback;
  const colour = t(`face.colour.${d.colour}` as Key).toLocaleLowerCase(lang());
  return d.accessory === "none" ? t("face.altPlain", { name, colour }) : t("face.alt", { name, colour, with: t(`face.with.${d.accessory}` as Key) });
}
