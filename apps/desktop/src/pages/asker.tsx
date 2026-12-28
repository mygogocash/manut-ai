// Who an ask is from: the name and the face that Needs you (item 380d) and Home's list of what waits (item 382c) show beside it, so that one
// ask is never two people's. Whose it is, is team.ts's to say (`askerOf`).
import type { ReactNode } from "react";
import { memberName } from "../lib/lead";
import { maskSecrets, revealHidden } from "../lib/secrets";
import { SessionFace } from "../sessions/SessionFace";
import { isCodingKey } from "../state/chatKeys";
import { askFrom, type AppState, type Ask } from "../state/store";
import { Avatar, DrawnFace } from "../ui";
import { memberLook } from "../ui/face";
import { askerOf } from "./team";

/** The member the ask itself names, as the live service raises every request in Manut's chat. */
const named = (a: Ask): string => (a.item.kind === "approval" && a.item.member ? revealHidden(maskSecrets(a.item.member)) : "");

/** Who asks, by where it was asked: a coding chat's folder and agent, or the title of the chat a member was asked in, with their name. */
export const askedIn = (s: AppState, a: Ask): string => named(a) || askFrom(s, a.bot);

/** Who asks, by name alone: the member, whichever chat of theirs it is, or a coding chat's folder and agent. */
export const askedBy = (s: AppState, a: Ask): string => named(a) || (isCodingKey(a.bot) ? askFrom(s, a.bot) : memberName(s.bots, askerOf(a)));

/** The face of who asks: the agent's mark for a coding chat, else the member's, whichever chat of theirs it is. An ask of another workspace is of
 *  that team's member, who may share an id with one here: it is drawn in the member's own look, asking, and never with the look, the picture or
 *  the state of the one here. */
export function askerFace(s: AppState, a: Ask, size: number): ReactNode {
  if (isCodingKey(a.bot)) return <SessionFace chatKey={a.bot} size={size} />;
  const about = a.item.kind === "approval" ? a.item.shop?.id : a.item.shopId;
  if (about !== undefined && about !== s.shops.current) return <DrawnFace look={memberLook(askerOf(a))} state="ask" size={size} />;
  return <Avatar bot={askerOf(a)} size={size} live />;
}
