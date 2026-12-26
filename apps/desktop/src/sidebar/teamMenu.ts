// What the side menu says of the team (item 381a, docs/design/team-first), kept apart from its markup (TeamList.tsx) so each rule is tested
// without a page. The team is listed as a chat app lists people: a face, a name, a time, and one line with what that person is doing.
//
// The line is My team's own (pages/teamRows.ts and teamLine.ts), said in the room a menu has, so the two never tell different things of one
// member. What is known is all that is said: a member whose jobs could not be read is Couldn't check and never Free, and while the
// connection is gone nothing claims to be happening now.
import type { FacePick, FaceState } from "@manut/faces";
import { clockOrDay } from "../app/time";
import { t } from "../i18n";
import type { MemberStatus } from "../pages/team";
import { lineWords } from "../pages/teamLine";
import type { TeamRow } from "../pages/teamRows";
import { MANY_MEMBERS, orderTiles, sameNames, tileName, tileSentence, tileWord } from "../pages/teamTiles";
import type { CharacterProfile } from "../runtime/characters";
import { faceState } from "../ui/face";
import { isTeamRow, type SideRow, type TeamSideRow } from "./menu";

/** How many rows of the team are drawn before Show more: the screenful My team counts too, so the chats under them stay in reach. */
export const TEAM_ROWS = MANY_MEMBERS;

/** One row of the team, in the words and marks TeamList.tsx draws. */
export interface TeamMenuRow {
  /** which row it is, as `currentRow` names the lit one */
  row: TeamSideRow;
  kind: "lead" | "member" | "character";
  /** the member as the runtime names it, or the character's id; "" for Manut's row while no lead is known */
  id: string;
  name: string;
  /** what they are doing, what waits for the person or how they stand; a character's role */
  line: string;
  /** when that came to be ("14:02", "Mon"), Now for a member at work, or null where there is no such moment to tell */
  time: string | null;
  /** blue at work, amber waiting for the person, red for one that needs a look; always beside words that say the same */
  dot: "work" | "wait" | "bad" | null;
  /** at work this moment, so the dot pulses: never while the rows are only the last known */
  moving: boolean;
  /** the state the face shows, or null for the face at rest */
  face: FaceState | null;
  /** a character's own look; a member's face knows its own */
  look?: FacePick;
  /** the row as one sentence: its name for a screen reader, and its tooltip, since a narrow menu cuts the line */
  label: string;
}

export interface TeamMenuInput {
  /** how the read of the members' list stands for the workspace shown */
  read: "pending" | "read" | "failed";
  /** the members' rows (pages/teamRows.ts), in the order the team is listed in; heard only once the list was read */
  members: readonly TeamRow[];
  /** the member whose chat Manut's row opens (menu.ts `homeBot`) */
  lead: string | null;
  characters: readonly Pick<CharacterProfile, "id" | "name" | "role" | "look">[];
  nowMs: number;
  /** the rows follow the runtime: false while the connection is gone or a kept copy is on show */
  live: boolean;
  /** every row is drawn, since the person asked for the rest */
  all: boolean;
}

const DOT: Partial<Record<MemberStatus, NonNullable<TeamMenuRow["dot"]>>> = { working: "work", needs: "wait", stuck: "bad" };

/** The line's words, without the marks My team sets a command in as code. */
const plain = (words: string): string => words.replace(/`/g, "");

/** A member's line: what they are doing at work, what waits or went wrong after the status that says so, and the status alone otherwise. A
 *  member whose work has no words is "Working now", or only "Working" while the rows are the last known. */
function lineOf(r: Pick<TeamRow, "status" | "line">, nowMs: number, live: boolean): string {
  const { status, line } = r;
  if (status === "working" && line?.kind === "doing" && (line.text || live)) return plain(lineWords(line, nowMs).words);
  if (status === "needs" && line?.kind === "asks" && line.text) return t("menu.team.waiting", { what: plain(line.text) });
  if (status === "stuck" && line?.kind === "stuck" && line.reason) return t("menu.team.look", { why: plain(line.reason) });
  return tileWord(status);
}

/** The row's sentence. A member at work says Working and then what at, since a turn's own words do not say it; every other line opens with
 *  the status. How many more asks wait is said here and not drawn, as the line has no room for it. */
function sentenceOf(r: Pick<TeamRow, "status" | "line">, i: { name: string; role: string; line: string; time: string | null; nowMs: number }): string {
  if (r.status === "working") {
    const doing = r.line?.kind === "doing" && r.line.text ? { kind: "doing" as const, words: i.line, meta: null } : null;
    return tileSentence({ name: i.name, role: i.role, status: r.status, detail: doing });
  }
  const more = r.line?.kind === "asks" ? lineWords(r.line, i.nowMs).meta : null;
  // a reason is a sentence of its own, whose full stop would stand in the middle of this one
  const word = i.line.replace(/[.。]$/, "");
  return tileSentence({ name: i.name, role: i.role, status: r.status, word, detail: null, extra: [more, i.time] });
}

function memberRow(r: TeamRow, i: Pick<TeamMenuInput, "lead" | "nowMs" | "live">, twice: ReadonlySet<string>): TeamMenuRow {
  const lead = r.name === i.lead;
  const working = r.status === "working";
  const name = tileName(r, twice);
  const line = lineOf(r, i.nowMs, i.live);
  const at = r.at ?? null;
  const time = working ? (i.live ? t("menu.team.now") : null) : at === null ? null : clockOrDay(at, i.nowMs);
  return {
    row: lead ? "manut" : `member:${r.name}`,
    kind: lead ? "lead" : "member",
    id: r.name,
    name,
    line,
    time,
    dot: DOT[r.status] ?? null,
    moving: working && i.live,
    face: working && !i.live ? null : faceState(r.status),
    // the name already carries the role when another member has the same one
    label: sentenceOf(r, { name, role: name === r.displayName ? r.description : "", line, time, nowMs: i.nowMs }),
  };
}

/** Manut's row when there is no member to draw it from: the team is being read, could not be, or the runtime lists nobody. */
function manutAlone(status: "checking" | "unread" | "offline"): TeamMenuRow {
  const name = t("menu.manut");
  return { row: "manut", kind: "lead", id: "", name, line: tileWord(status), time: null, dot: null, moving: false, face: null, label: tileSentence({ name, role: "", status, detail: null }) };
}

/** A character: its role stands where a member's status does, since a character has none. */
function characterRow(c: TeamMenuInput["characters"][number]): TeamMenuRow {
  const label = [c.name, t("char.mentionKind"), c.role].filter(Boolean).join(t("team.join"));
  return { row: `character:${c.id}`, kind: "character", id: c.id, name: c.name, line: c.role, time: null, dot: null, moving: false, face: null, look: c.look, label };
}

/** The rows drawn, and how many are folded away under Show more. Manut's row is always among them, as it is the way to the lead's chat: until
 *  the team was read it stands alone, since what the store holds until then may be another workspace's team. The members come in My team's
 *  order (`orderTiles`: in a big team who waits and who works come first), and the characters after them. Characters are kept on this
 *  computer, so they stay when the team could not be read; while it is still being read they wait, or the rows would jump as it arrives. */
export function teamMenu(i: TeamMenuInput): { rows: TeamMenuRow[]; folded: number } {
  const characters = i.characters.map(characterRow);
  if (i.read === "pending") return { rows: [manutAlone("checking")], folded: 0 };
  const twice = sameNames(i.members);
  const members = i.read === "failed" ? [manutAlone("unread")] : orderTiles(i.members).map((r) => memberRow(r, i, twice));
  if (!members.some((r) => r.kind === "lead")) members.unshift(manutAlone("offline"));
  const every = [...members, ...characters];
  const rows = i.all ? every : every.slice(0, TEAM_ROWS);
  return { rows, folded: every.length - rows.length };
}

/** The row lit among those drawn: someone's own, or My team's heading when theirs is folded away or not listed, so the place open is always
 *  marked somewhere. Every other place is lit as `currentRow` says. */
export function litRow(current: SideRow | null, rows: readonly Pick<TeamMenuRow, "row">[]): SideRow | null {
  return current === null || !isTeamRow(current) || rows.some((r) => r.row === current) ? current : "team";
}
