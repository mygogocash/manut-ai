// Remote-to-remote project copy orchestration for the web and phone Your Mac tab (item 108i, docs/multi-machine.md, part 10
// and rule R12). Keeps every permission, road-limit, digest-binding, cancellation, and error-mapping check apart from React
// so tests can drive every failure path directly without a DOM.
import {
  type Machines,
  type MacRemote,
  type MoveList,
  type MoveRoad,
  type MoveSource,
  type MoveTarget,
  isDigest,
  mayMove,
  moveDigest,
  moveLimit,
  moveRoadOf,
  moveTotal,
  readMoveList,
  readMovePlan,
  remoteSource,
  remoteTarget,
  runMove,
} from "@manut/machine-client";
import type { MoveWhyKey } from "../strings/mac";

export interface MoveTargetChoice {
  readonly id: string;
  /** The machine's own name, or "" before it reported one. */
  readonly name: string;
  /** The transport road this connection uses for size-limit checks (`door` vs `relay`). */
  readonly road: MoveRoad;
}

export type MoveStage = "opening_target" | "opening_source" | "streaming";

export type MoveReadOutcome =
  | { readonly ok: true; readonly project: string; readonly list: MoveList; readonly digest: string }
  | { readonly ok: false; readonly why: string };

export type MoveOutcome =
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly why: string };

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;
const MAX_FOLDER_BYTES = 1024;

/** Whether `remote` is paired, live, holds Work with both `move_list` and `move_out`, and lists at least one project. */
export function canMoveFrom(remote: MacRemote): boolean {
  const view = remote.view;
  return (
    view.phase === "paired"
    && view.link === "live"
    && mayMove(remote).out
    && remote.may("move_list")
    && view.projects.length > 0
  );
}

/** Other paired machines that are live and accept an incoming project move (`mayMove(r).in`). */
export function moveTargetChoices(machines: Machines | null, sourceHost: string): MoveTargetChoice[] {
  return (machines?.entries ?? []).flatMap((entry) => {
    if (entry.id === sourceHost) return [];
    const view = entry.remote.view;
    if (view.phase !== "paired" || view.link !== "live" || !mayMove(entry.remote).in) return [];
    return [{ id: entry.id, name: view.machine?.status.name ?? "", road: moveRoadOf(entry.remote) }];
  });
}

/** Maximum byte budget allowed across the source and target roads (256 MiB whenever either end uses the relay). */
export function moveByteLimit(sourceRoad: MoveRoad, targetRoad?: MoveRoad | null): number {
  return targetRoad === undefined ? moveLimit(sourceRoad) : Math.min(moveLimit(sourceRoad), moveLimit(targetRoad));
}

/** Human-readable byte size for project plans and transfer progress, deterministic across runtimes. */
export function formatMoveBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.floor(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/** Formats a byte size known to exceed `limit` so boundary overages (e.g. 256 MiB + 1 B) never round down to the limit text. */
export function formatOverLimitBytes(bytes: number, limit: number): string {
  const formatted = formatMoveBytes(bytes);
  if (bytes <= limit || formatted !== formatMoveBytes(limit)) return formatted;
  const mb = Math.ceil((bytes / (1024 * 1024)) * 10) / 10;
  return `${mb.toFixed(1)} MB`;
}

/** Rejects blank, control-bearing, or oversized destination folders before prompting either machine. */
export function isSafeTargetFolder(folder: string): boolean {
  const trimmed = folder.trim();
  if (!trimmed || CONTROL_CHARS.test(trimmed)) return false;
  return new TextEncoder().encode(trimmed).length <= MAX_FOLDER_BYTES;
}

/** Clears a settled move `open` operation note so `MacTab`'s `OperationNote` never displays a premature "Done" during
 *  streaming or a misclassified `passkey_refused` banner for move-specific refusal codes (`exists`, `detached`, etc.). */
function clearSettledMoveOperation(remote: MacRemote): void {
  if (remote.view.phase === "paired" && !remote.view.operation.busy && !remote.view.operation.confirm) {
    remote.clearOperation();
  }
}

/** Reads what would move from a listed project on `remote` without starting any copy or asking for a passkey. */
export async function readRemoteProject(
  remote: MacRemote,
  project: string,
  picks?: readonly string[],
): Promise<MoveReadOutcome> {
  const view = remote.view;
  if (view.phase !== "paired" || view.link !== "live") return { ok: false, why: "no_answer" };
  if (!mayMove(remote).out || !remote.may("move_list")) return { ok: false, why: "level" };
  if (!view.projects.some((p) => p.id === project)) return { ok: false, why: "no_project" };
  try {
    const got = await remoteSource(remote).list(project, picks);
    if (!got.ok) return got;
    const verified = readMovePlan(got.list.plan);
    if (!verified) return { ok: false, why: "bad_plan" };
    const digest = await moveDigest(verified);
    return { ok: true, project, list: { ...got.list, plan: verified }, digest };
  } catch {
    return { ok: false, why: "no_answer" };
  }
}

/** Copies a listed project from `sourceHost` to `targetHost` strictly as `list` showed it.
 *  Fails closed before prompting either machine if either end is offline or lacks Work, if the list or plan is malformed,
 *  if the plan no longer hashes to `expectedDigest`, or if the declared size exceeds the road limit. Never deletes anything
 *  on either side, and cancels any in-flight `open` passkey operation cleanly on abort without touching unrelated operations. */
export async function moveBetweenMachines(args: {
  machines: Machines;
  sourceHost: string;
  targetHost: string;
  project: string;
  list: MoveList;
  expectedDigest: string;
  folder: string;
  signal?: AbortSignal;
  onStage?(stage: MoveStage): void;
  progress?(done: number, total: number): void;
}): Promise<MoveOutcome> {
  if (args.signal?.aborted) return { ok: false, why: "cancelled" };
  if (args.sourceHost === args.targetHost) return { ok: false, why: "same_machine" };

  const sourceRemote = args.machines.entries.find((e) => e.id === args.sourceHost)?.remote;
  const targetRemote = args.machines.entries.find((e) => e.id === args.targetHost)?.remote;
  if (!sourceRemote || !targetRemote) return { ok: false, why: "no_answer" };

  const sourceView = sourceRemote.view;
  const targetView = targetRemote.view;
  if (sourceView.phase !== "paired" || sourceView.link !== "live" || targetView.phase !== "paired" || targetView.link !== "live") {
    return { ok: false, why: "no_answer" };
  }
  if (!mayMove(sourceRemote).out || !sourceRemote.may("move_list") || !mayMove(targetRemote).in) {
    return { ok: false, why: "level" };
  }
  if (!sourceView.projects.some((p) => p.id === args.project)) {
    return { ok: false, why: "no_project" };
  }
  if (sourceView.operation.busy || sourceView.operation.confirm || targetView.operation.busy || targetView.operation.confirm) {
    return { ok: false, why: "busy" };
  }

  const folder = args.folder.trim();
  if (!isSafeTargetFolder(folder)) return { ok: false, why: "bad_path" };

  const checkedList = readMoveList(args.list);
  if (!checkedList) return { ok: false, why: "bad_plan" };
  if (!isDigest(args.expectedDigest)) return { ok: false, why: "changed" };
  const actualDigest = await moveDigest(checkedList.plan);
  if (actualDigest !== args.expectedDigest) return { ok: false, why: "changed" };

  const rawSource = remoteSource(sourceRemote);
  const rawTarget = remoteTarget(targetRemote);
  const limit = moveByteLimit(rawSource.road, rawTarget.road);
  if (checkedList.estimate > limit || moveTotal(checkedList.plan, 0) > limit) {
    return { ok: false, why: "too_large" };
  }

  // Track whichever machine currently owns this move's in-flight `moveOpen` call so abort cancels it immediately (even while
  // awaiting challenge or `passkeys.get`), without touching unrelated operations once chunk streaming starts.
  let openingRemote: MacRemote | null = null;
  const onAbort = () => {
    if (openingRemote && openingRemote.view.phase === "paired") {
      openingRemote.clearOperation();
    }
  };
  args.signal?.addEventListener("abort", onAbort, { once: true });

  const source: MoveSource = {
    get road() { return rawSource.road; },
    list: (project, branches) => rawSource.list(project, branches),
    async open(project, branches, digest) {
      if (args.signal?.aborted) return { ok: false, why: "cancelled" };
      openingRemote = sourceRemote;
      args.onStage?.("opening_source");
      try {
        const res = await rawSource.open(project, branches, digest);
        clearSettledMoveOperation(sourceRemote);
        if (args.signal?.aborted) {
          if (res.ok) await rawSource.end(res.move).catch(() => undefined);
          return { ok: false, why: "cancelled" };
        }
        return res;
      } finally {
        if (openingRemote === sourceRemote) openingRemote = null;
      }
    },
    async read(move, part, index, offset) {
      if (args.signal?.aborted) return { ok: false, why: "cancelled" };
      return rawSource.read(move, part, index, offset);
    },
    end: (move) => rawSource.end(move),
  };

  const target: MoveTarget = {
    get road() { return rawTarget.road; },
    async open(digest, destFolder) {
      if (args.signal?.aborted) return { ok: false, why: "cancelled" };
      openingRemote = targetRemote;
      args.onStage?.("opening_target");
      try {
        const res = await rawTarget.open(digest, destFolder);
        clearSettledMoveOperation(targetRemote);
        if (args.signal?.aborted) {
          if (res.ok) await rawTarget.end(res.move).catch(() => undefined);
          return { ok: false, why: "cancelled" };
        }
        return res;
      } finally {
        if (openingRemote === targetRemote) openingRemote = null;
      }
    },
    async plan(move, plan, bundle) {
      if (args.signal?.aborted) return { ok: false, why: "cancelled" };
      args.onStage?.("streaming");
      return rawTarget.plan(move, plan, bundle);
    },
    async write(move, part, index, offset, data) {
      if (args.signal?.aborted) return { ok: false, why: "cancelled" };
      return rawTarget.write(move, part, index, offset, data);
    },
    async finish(move) {
      if (args.signal?.aborted) return { ok: false, why: "cancelled" };
      return rawTarget.finish(move);
    },
    end: (move) => rawTarget.end(move),
  };

  try {
    const result = await runMove({
      source,
      target,
      project: args.project,
      list: checkedList,
      folder,
      ...(args.signal ? { signal: args.signal } : {}),
      ...(args.progress ? { progress: args.progress } : {}),
    });
    if (!result.ok) {
      return args.signal?.aborted ? { ok: false, why: "cancelled" } : result;
    }
    if (typeof result.name !== "string" || result.name.trim() === "") {
      return { ok: false, why: "other" };
    }
    return result;
  } catch {
    return { ok: false, why: args.signal?.aborted ? "cancelled" : "other" };
  } finally {
    args.signal?.removeEventListener("abort", onAbort);
    openingRemote = null;
  }
}

const WHY: Record<string, MoveWhyKey> = {
  level: "level",
  not_offered: "notOffered",
  unknown_request: "notOffered",
  no_project: "noProject",
  same_machine: "sameMachine",
  changed: "changed",
  too_large: "tooLarge",
  exists: "exists",
  outside_home: "outsideHome",
  bad_path: "badPath",
  malformed: "badPath",
  link: "badPath",
  not_a_folder: "badPath",
  no_parent: "noParent",
  in_repository: "inRepository",
  busy: "busy",
  disk_critical: "diskCritical",
  config_risk: "configRisk",
  lane: "lane",
  detached: "detached",
  no_commits: "noCommits",
  not_git: "notGit",
  not_root: "notGit",
  too_many: "tooMany",
  odd_name: "oddName",
  typechange: "oddName",
  hash: "hash",
  offset: "hash",
  over: "hash",
  incomplete: "hash",
  bad_chunk: "hash",
  bad_plan: "hash",
  planned: "hash",
  late: "passkey",
  expired: "passkey",
  unknown: "passkey",
  passkey_failed: "passkey",
  passkey_refused: "passkey",
  wrong_credential: "passkey",
  no_verification: "passkey",
  counter: "passkey",
  bad_signature: "passkey",
  no_answer: "noAnswer",
  cancelled: "cancelled",
};

/** Maps a wire or client refusal code to a fixed translation key, never echoing raw codes, paths, or prototype properties. */
export function moveWhyKey(code: string): MoveWhyKey {
  return Object.prototype.hasOwnProperty.call(WHY, code) ? WHY[code]! : "other";
}
