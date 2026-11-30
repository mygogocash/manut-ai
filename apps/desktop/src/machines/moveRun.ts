// What the Move to another machine sheet does, apart from how it is drawn (MoveProject.tsx), so a test can run every step without a
// window (item 108i, docs/multi-machine.md, part 10): which machines a project may go to, reading the project, and the move itself,
// which is the shared client's `runMove` between this Mac (read directly, `moveEnds.ts`) and the machine the person chose.
import { type Machines, type MoveList, mayMove, remoteTarget, runMove } from "@manut/machine-client";
import type { Key } from "../i18n";
import { projectIdOf } from "../remote/localMoves";
import type { MachineMoves } from "../remote/moves";
import { localSource } from "./moveEnds";

export interface MoveTargetChoice {
  readonly id: string;
  /** The machine's own name, or "" before it said it. */
  readonly name: string;
}

/** The machines a project may be moved to: connected, with this connection holding Work there and the machine serving the move. */
export function moveTargets(machines: Machines | null): MoveTargetChoice[] {
  return (machines?.entries ?? []).flatMap((e) => {
    const view = e.remote.view;
    return view.phase === "paired" && mayMove(e.remote).in ? [{ id: e.id, name: view.machine?.status.name ?? "" }] : [];
  });
}

/** What would go from this Mac's project at `folder`, for the branches picked (none: the current one and its base), with the
 *  project's id as this machine lists it. Nothing moves; the shell only reads. */
export async function readProject(moves: MachineMoves, session: string, folder: string, picks: readonly string[] | undefined, idOf: (folder: string) => Promise<string> = projectIdOf):
  Promise<{ ok: true; project: string; list: MoveList } | { ok: false; why: string }> {
  const project = await idOf(folder);
  const got = await localSource(moves, session).list(project, picks);
  return got.ok ? { ok: true, project, list: got.list } : got;
}

export type MoveOutcome = { ok: true; name: string } | { ok: false; why: string };

/** Moves the project, exactly as `list` showed it, to the new `folder` on the machine `host`. The digest both ends are bound to is
 *  computed from `list`, so it is the list the person read. This Mac's own yes is the press that called this; the machine asks for
 *  its own with a passkey. */
export async function moveProject(args: {
  moves: MachineMoves;
  session: string;
  machines: Machines;
  host: string;
  project: string;
  list: MoveList;
  folder: string;
  signal?: AbortSignal;
  progress?(done: number, total: number): void;
}): Promise<MoveOutcome> {
  const remote = args.machines.entries.find((e) => e.id === args.host)?.remote;
  if (!remote || !mayMove(remote).in) return { ok: false, why: "level" };
  return runMove({ source: localSource(args.moves, args.session), target: remoteTarget(remote), project: args.project, list: args.list, folder: args.folder, ...(args.signal ? { signal: args.signal } : {}), ...(args.progress ? { progress: args.progress } : {}) });
}

const WHY: Record<string, Key> = {
  level: "move.why.level",
  not_offered: "move.why.notOffered", unknown_request: "move.why.notOffered",
  no_project: "move.why.noProject",
  changed: "move.why.changed",
  too_large: "move.why.tooLarge",
  exists: "move.why.exists",
  outside_home: "move.why.outsideHome",
  bad_path: "move.why.badPath", malformed: "move.why.badPath", link: "move.why.badPath", not_a_folder: "move.why.badPath",
  no_parent: "move.why.noParent",
  in_repository: "move.why.inRepository",
  busy: "move.why.busy",
  disk_critical: "move.why.diskCritical",
  config_risk: "move.why.configRisk",
  lane: "move.why.lane",
  detached: "move.why.detached",
  no_commits: "move.why.noCommits",
  not_git: "move.why.notGit", not_root: "move.why.notGit",
  too_many: "move.why.tooMany",
  odd_name: "move.why.oddName", typechange: "move.why.oddName",
  hash: "move.why.hash", offset: "move.why.hash", over: "move.why.hash", incomplete: "move.why.hash", bad_chunk: "move.why.hash", bad_plan: "move.why.hash", planned: "move.why.hash",
  late: "move.why.passkey", expired: "move.why.passkey", unknown: "move.why.passkey", passkey_failed: "move.why.passkey", passkey_refused: "move.why.passkey", wrong_credential: "move.why.passkey",
  no_verification: "move.why.passkey", counter: "move.why.passkey", bad_signature: "move.why.passkey",
  no_answer: "move.why.noAnswer",
  cancelled: "move.why.cancelled",
};

/** The words for a reason a move did not happen: the machine's own short code, or `move.why.other` for one this build does not know.
 *  A machine chooses the code, so `constructor` and `__proto__` are as unknown as any other word: only the table's own names count. */
export const whyKey = (code: string): Key => (Object.prototype.hasOwnProperty.call(WHY, code) ? WHY[code]! : "move.why.other");
