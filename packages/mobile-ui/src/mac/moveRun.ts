// Remote-to-remote project copy orchestration for the web and phone Your Mac tab (item 108i, docs/multi-machine.md, part 10
// and rule R12). Keeps every permission, road-limit, digest-binding, cancellation, and error-mapping check apart from React
// so tests can drive every failure path directly without a DOM.
import {
  type Machines,
  type MacRemote,
  type MoveList,
  type MoveRemote,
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

export type MoveStage = "opening_target" | "opening_source" | "streaming" | "finishing";

export type MoveReadOutcome =
  | { readonly ok: true; readonly project: string; readonly list: MoveList; readonly digest: string }
  | { readonly ok: false; readonly why: string };

export type MoveOutcome =
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly why: string; readonly uncertain?: boolean };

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

/** Largest byte count declared by `list` (`estimate` vs. the plan's patch and new files).
 *  Fails closed to `Infinity` if any declared size is non-finite or negative. */
export function moveDeclaredBytes(list: MoveList): number {
  const planTotal = moveTotal(list.plan, 0);
  if (!Number.isFinite(list.estimate) || list.estimate < 0 || !Number.isFinite(planTotal) || planTotal < 0) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.max(list.estimate, planTotal);
}

/** Formats a byte size known to exceed `limit` so boundary overages (e.g. 256 MiB + 1 B or 4 GiB + 1 B) never round down to the limit text. */
export function formatOverLimitBytes(bytes: number, limit: number): string {
  const formatted = formatMoveBytes(bytes);
  if (!Number.isFinite(bytes) || bytes <= limit || formatted !== formatMoveBytes(limit)) return formatted;
  if (limit >= 1024 * 1024 * 1024) {
    const gb = Math.ceil((bytes / (1024 * 1024 * 1024)) * 10) / 10;
    return `${gb.toFixed(1)} GB`;
  }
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

/** Wraps `remote` for `moveAsk`-only steps (`list`, `read`, `plan`, `write`, `finish`, `end`) so an unrelated prior or
 *  concurrent `remote.view.operation.note` (e.g. from `Editor` or `Terminal`) never bleeds into `reasonOf`. */
function askOnlyRemote(remote: MacRemote): MoveRemote {
  return {
    get view() {
      const v = remote.view;
      return {
        phase: v.phase,
        road: v.phase === "paired" ? v.road : undefined,
        operation: undefined,
      };
    },
    may: (name) => remote.may(name),
    moveOpen: (name, payload) => remote.moveOpen(name, payload),
    moveAsk: (message, ms) => remote.moveAsk(message, ms),
  };
}

/** Races an in-flight `moveOpen` RPC against `signal` so Cancel immediately unblocks the UI even during slow packing or
 *  WebAuthn prompts; if the detached `open` settles late after abort, staging is cleaned up without clearing an unrelated
 *  later operation's `operation.note`. */
async function openWithAbort<R extends { readonly ok: true; readonly move: string } | { readonly ok: false; readonly why: string }>(
  remote: MacRemote,
  start: () => Promise<R>,
  end: (move: string) => Promise<void>,
  signal: AbortSignal | undefined,
): Promise<R | { readonly ok: false; readonly why: "cancelled" | "no_answer" }> {
  if (signal?.aborted) return { ok: false, why: "cancelled" };
  const pending = start();
  if (!signal) {
    const res = await pending;
    clearSettledMoveOperation(remote);
    return res;
  }
  return await new Promise<R | { readonly ok: false; readonly why: "cancelled" | "no_answer" }>((resolve) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, why: "cancelled" });
    };
    signal.addEventListener("abort", onAbort, { once: true });
    pending.then(
      (res) => {
        signal.removeEventListener("abort", onAbort);
        if (settled || signal.aborted) {
          // Never clear `remote.view.operation` after abort: an unrelated later operation may own it now.
          if (res.ok) void end(res.move).catch(() => undefined);
          if (!settled) {
            settled = true;
            resolve({ ok: false, why: "cancelled" });
          }
          return;
        }
        settled = true;
        clearSettledMoveOperation(remote);
        resolve(res);
      },
      () => {
        signal.removeEventListener("abort", onAbort);
        if (!settled) {
          settled = true;
          resolve({ ok: false, why: signal.aborted ? "cancelled" : "no_answer" });
        }
      },
    );
  });
}

/** Races an in-flight chunk/plan/finish RPC against `signal` so Cancel responds immediately and detaches late answers safely. */
async function raceStepAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
): Promise<T | { readonly ok: false; readonly why: "cancelled" | "no_answer" }> {
  if (!signal) return promise;
  if (signal.aborted) {
    promise.catch(() => undefined);
    return { ok: false, why: "cancelled" };
  }
  return await new Promise<T | { readonly ok: false; readonly why: "cancelled" | "no_answer" }>((resolve) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, why: "cancelled" });
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener("abort", onAbort);
        if (settled) return;
        settled = true;
        resolve(val);
      },
      () => {
        signal.removeEventListener("abort", onAbort);
        if (settled) return;
        settled = true;
        resolve({ ok: false, why: signal.aborted ? "cancelled" : "no_answer" });
      },
    );
  });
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
    const got = await remoteSource(askOnlyRemote(remote)).list(project, picks);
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

  const openSource = remoteSource(sourceRemote);
  const askSource = remoteSource(askOnlyRemote(sourceRemote));
  const openTarget = remoteTarget(targetRemote);
  const askTarget = remoteTarget(askOnlyRemote(targetRemote));
  const limit = moveByteLimit(openSource.road, openTarget.road);
  if (moveDeclaredBytes(checkedList) > limit) {
    return { ok: false, why: "too_large" };
  }

  // Track whichever machine currently owns this move's in-flight `moveOpen` call so abort cancels it immediately (even while
  // awaiting challenge or `passkeys.get`), without touching unrelated operations once chunk streaming starts.
  let openingRemote: MacRemote | null = null;
  // Once `target.finish` has been sent over the wire, an abort or lost answer cannot prove nothing was built on the target.
  let finishDispatched = false;
  const onAbort = () => {
    const current = openingRemote;
    openingRemote = null;
    if (current && current.view.phase === "paired") {
      current.clearOperation();
    }
  };
  args.signal?.addEventListener("abort", onAbort, { once: true });

  const source: MoveSource = {
    get road() { return openSource.road; },
    list: (project, branches) => askSource.list(project, branches),
    async open(project, branches, digest) {
      if (args.signal?.aborted) return { ok: false, why: "cancelled" };
      const v = sourceRemote.view;
      if (v.phase !== "paired" || v.link !== "live") return { ok: false, why: "no_answer" };
      if (v.operation.busy || v.operation.confirm) return { ok: false, why: "busy" };
      openingRemote = sourceRemote;
      args.onStage?.("opening_source");
      try {
        return await openWithAbort(
          sourceRemote,
          () => openSource.open(project, branches, digest),
          (move) => askSource.end(move),
          args.signal,
        );
      } finally {
        if (openingRemote === sourceRemote) openingRemote = null;
      }
    },
    async read(move, part, index, offset) {
      if (args.signal?.aborted) return { ok: false, why: "cancelled" };
      return await raceStepAbort(askSource.read(move, part, index, offset), args.signal);
    },
    end: (move) => askSource.end(move),
  };

  const target: MoveTarget = {
    get road() { return openTarget.road; },
    async open(digest, destFolder) {
      if (args.signal?.aborted) return { ok: false, why: "cancelled" };
      const v = targetRemote.view;
      if (v.phase !== "paired" || v.link !== "live") return { ok: false, why: "no_answer" };
      if (v.operation.busy || v.operation.confirm) return { ok: false, why: "busy" };
      openingRemote = targetRemote;
      args.onStage?.("opening_target");
      try {
        return await openWithAbort(
          targetRemote,
          () => openTarget.open(digest, destFolder),
          (move) => askTarget.end(move),
          args.signal,
        );
      } finally {
        if (openingRemote === targetRemote) openingRemote = null;
      }
    },
    async plan(move, plan, bundle) {
      if (args.signal?.aborted) return { ok: false, why: "cancelled" };
      args.onStage?.("streaming");
      return await raceStepAbort(askTarget.plan(move, plan, bundle), args.signal);
    },
    async write(move, part, index, offset, data) {
      if (args.signal?.aborted) return { ok: false, why: "cancelled" };
      return await raceStepAbort(askTarget.write(move, part, index, offset, data), args.signal);
    },
    async finish(move) {
      if (args.signal?.aborted) return { ok: false, why: "cancelled" };
      finishDispatched = true;
      args.onStage?.("finishing");
      return await raceStepAbort(askTarget.finish(move), args.signal);
    },
    end: (move) => askTarget.end(move),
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
      if (args.signal?.aborted) {
        return finishDispatched ? { ok: false, why: "cancelled", uncertain: true } : { ok: false, why: "cancelled" };
      }
      return finishDispatched && result.why === "no_answer" ? { ...result, uncertain: true } : result;
    }
    if (typeof result.name !== "string" || result.name.trim() === "") {
      return { ok: false, why: "other" };
    }
    return result;
  } catch {
    if (args.signal?.aborted) {
      return finishDispatched ? { ok: false, why: "cancelled", uncertain: true } : { ok: false, why: "cancelled" };
    }
    return { ok: false, why: "other" };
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
