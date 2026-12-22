// Pure advisory shared-path overlap comparison across parallel lanes within one authorized repository (UX E06, #1120).
// Invariants:
// - Strictly scoped to one authorized repository (`repoRoot` exact match + optional `authorize` predicate).
//   Identical relative paths in different repositories NEVER produce an overlap.
// - Groups lanes by comparable base branch; missing paths, truncated/incomplete lists, and unknown/moved bases
//   are explicitly surfaced in `unknownLanes` rather than silently treated as "no overlap".
// - Detects both direct path overlaps and rename overlaps (`from` -> `path`).
// - Purely advisory: every finding carries `advisoryOnly: true, provenConflict: false` and suggests an inspection
//   order only (never blocks merges, mutates branches, reorders, or removes work).
// - Panel open state is bounded (`MAX_OVERLAP_REPOS = 30`) and cleared on deliberate sign-out (`onDraftGen`)
//   and workspace switch (`onShopMoved`).
import { useSyncExternalStore } from "react";
import { onDraftGen, onShopMoved } from "../app/draftScope";
import { changes } from "../lib/changes";
import { maskSecrets } from "../lib/secrets";
import { pathKey } from "../sessions/folders";
import type { LaneStatus } from "./lane";

export const MAX_PATHS_PER_LANE = 200;
export const MAX_OVERLAP_REPOS = 30;

export interface LaneChangedPath {
  path: string;
  /** Old path before a git rename, when available (`DiffFile.from`). */
  from?: string;
  kind?: "add" | "delete" | "update";
}

export interface LaneOverlapInput {
  id: string;
  title: string;
  branch: string | null;
  repoRoot: string | null;
  base: string | null;
  status: LaneStatus;
  merged?: boolean;
  /** Observed changed paths for this lane, or `null` when path data has not been read / is unavailable. */
  paths: readonly LaneChangedPath[] | null;
  /** True when the path list was truncated or incomplete (`moreFiles > 0` or capped). */
  incomplete?: boolean;
  /** True when the lane folder moved off its own branch (`branch.kind === "moved"`). */
  movedOffBranch?: boolean;
  /** True when the lane has no comparable base branch. */
  incomparableBase?: boolean;
  startedAt?: number;
  lastAt?: number;
  added?: number;
  removed?: number;
}

export interface SharedPathLaneHit {
  laneId: string;
  title: string;
  branch: string | null;
  status: LaneStatus;
  role: "path" | "rename_from";
  /** Present when this lane matched via a rename (`from -> path`). */
  renameFrom?: string;
  renameTo?: string;
}

export interface SharedPathOverlap {
  path: string;
  base: string;
  viaRename: boolean;
  lanes: SharedPathLaneHit[];
  advisoryOnly: true;
  provenConflict: false;
}

export type UnknownOverlapReason = "missing_paths" | "incomplete_paths" | "incomparable_base";

export interface UnknownLaneEntry {
  laneId: string;
  title: string;
  branch: string | null;
  reasons: UnknownOverlapReason[];
}

export type InspectionOrderReason = "checked_smaller_surface" | "smaller_overlap" | "inspect_after_ready";

export interface SuggestedInspectionItem {
  laneId: string;
  title: string;
  branch: string | null;
  base: string;
  status: LaneStatus;
  sharedPathCount: number;
  sharedPaths: string[];
  reason: InspectionOrderReason;
  advisoryOnly: true;
}

export interface LaneOverlapReport {
  repoRoot: string | null;
  advisoryOnly: true;
  provenConflict: false;
  comparedBases: string[];
  /** Non-empty when active lanes in this repository target more than one distinct base branch. */
  differentBases: string[];
  participatingLaneIds: string[];
  overlaps: SharedPathOverlap[];
  suggestedOrder: SuggestedInspectionItem[];
  unknownLanes: UnknownLaneEntry[];
}

/** Normalize a repository-relative path for deterministic comparison across separators and leading `./`. */
export function normalizeRepoPath(raw: string): string {
  const s = raw.trim().replace(/\\/g, "/");
  let out = s;
  while (out.startsWith("./")) out = out.slice(2);
  while (out.startsWith("/")) out = out.slice(1);
  while (out.endsWith("/") && out.length > 1) out = out.slice(0, -1);
  return out.replace(/\/{2,}/g, "/");
}

function sameRepo(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  return pathKey(a) === pathKey(b);
}

const STATUS_RANK: Record<LaneStatus, number> = {
  checked: 0,
  working: 1,
  needs_you: 2,
  not_run: 3,
  unconfirmed: 4,
  stale: 5,
  tests_failed: 6,
  reverted: 7,
  failed: 8,
};

export interface CompareOverlapOptions {
  repoRoot: string | null;
  authorize?: (lane: LaneOverlapInput) => boolean;
}

/** Compare observed changed paths across parallel lanes within one authorized repository and comparable bases. */
export function compareLaneOverlaps(
  lanes: readonly LaneOverlapInput[],
  opts: CompareOverlapOptions,
): LaneOverlapReport {
  const repoRoot = opts.repoRoot;
  const authorize = opts.authorize ?? (() => true);
  if (!repoRoot) {
    return {
      repoRoot: null,
      advisoryOnly: true,
      provenConflict: false,
      comparedBases: [],
      differentBases: [],
      participatingLaneIds: [],
      overlaps: [],
      suggestedOrder: [],
      unknownLanes: [],
    };
  }

  // Strictly filter to active (unmerged), authorized lanes belonging to this exact repository.
  const scoped = lanes.filter((l) => !l.merged && sameRepo(l.repoRoot, repoRoot) && authorize(l));

  const unknownMap = new Map<string, UnknownLaneEntry>();
  const addUnknown = (lane: LaneOverlapInput, reason: UnknownOverlapReason) => {
    const existing = unknownMap.get(lane.id);
    if (existing) {
      if (!existing.reasons.includes(reason)) existing.reasons.push(reason);
    } else {
      unknownMap.set(lane.id, {
        laneId: lane.id,
        title: maskSecrets(lane.title),
        branch: lane.branch,
        reasons: [reason],
      });
    }
  };

  const byBase = new Map<string, LaneOverlapInput[]>();
  for (const lane of scoped) {
    if (lane.paths === null) addUnknown(lane, "missing_paths");
    if (lane.incomplete) addUnknown(lane, "incomplete_paths");

    const base = lane.base?.trim() || null;
    if (!base || lane.movedOffBranch || lane.incomparableBase) {
      addUnknown(lane, "incomparable_base");
      continue;
    }
    const list = byBase.get(base);
    if (list) list.push(lane);
    else byBase.set(base, [lane]);
  }

  const comparedBases = [...byBase.keys()].sort();
  const differentBases = comparedBases.length > 1 ? comparedBases : [];
  const overlaps: SharedPathOverlap[] = [];
  const sharedByLane = new Map<string, { lane: LaneOverlapInput; base: string; paths: Set<string> }>();

  for (const base of comparedBases) {
    const group = byBase.get(base) ?? [];
    if (group.length < 2) continue;

    // Index normalized paths and rename sources (`from`) for each lane in this base group.
    const pathIndex = new Map<string, SharedPathLaneHit[]>();
    for (const lane of group) {
      if (!lane.paths || lane.paths.length === 0) continue;
      const seenForLane = new Set<string>();
      for (const entry of lane.paths.slice(0, MAX_PATHS_PER_LANE)) {
        const curPath = normalizeRepoPath(entry.path);
        const fromPath = entry.from ? normalizeRepoPath(entry.from) : "";
        const isRename = Boolean(fromPath && curPath && fromPath !== curPath);

        if (curPath && !seenForLane.has(curPath)) {
          seenForLane.add(curPath);
          const list = pathIndex.get(curPath) ?? [];
          list.push({
            laneId: lane.id,
            title: maskSecrets(lane.title),
            branch: lane.branch,
            status: lane.status,
            role: "path",
            ...(isRename ? { renameFrom: fromPath, renameTo: curPath } : {}),
          });
          pathIndex.set(curPath, list);
        }
        if (isRename && !seenForLane.has(fromPath)) {
          seenForLane.add(fromPath);
          const list = pathIndex.get(fromPath) ?? [];
          list.push({
            laneId: lane.id,
            title: maskSecrets(lane.title),
            branch: lane.branch,
            status: lane.status,
            role: "rename_from",
            renameFrom: fromPath,
            renameTo: curPath,
          });
          pathIndex.set(fromPath, list);
        }
      }
    }

    const sortedPaths = [...pathIndex.keys()].sort();
    for (const sharedPath of sortedPaths) {
      const hits = pathIndex.get(sharedPath)!;
      if (hits.length < 2) continue;
      const viaRename = hits.some((h) => h.role === "rename_from" || Boolean(h.renameFrom));
      overlaps.push({
        path: maskSecrets(sharedPath),
        base,
        viaRename,
        lanes: hits,
        advisoryOnly: true,
        provenConflict: false,
      });
      for (const h of hits) {
        const laneObj = group.find((g) => g.id === h.laneId)!;
        const cur = sharedByLane.get(h.laneId);
        if (cur) cur.paths.add(sharedPath);
        else sharedByLane.set(h.laneId, { lane: laneObj, base, paths: new Set([sharedPath]) });
      }
    }
  }

  // Build purely advisory suggested inspection order across participating lanes.
  const participating = [...sharedByLane.values()];
  participating.sort((a, b) => {
    const rankDiff = (STATUS_RANK[a.lane.status] ?? 9) - (STATUS_RANK[b.lane.status] ?? 9);
    if (rankDiff !== 0) return rankDiff;
    const sharedDiff = a.paths.size - b.paths.size;
    if (sharedDiff !== 0) return sharedDiff;
    const churnA = (a.lane.added ?? 0) + (a.lane.removed ?? 0);
    const churnB = (b.lane.added ?? 0) + (b.lane.removed ?? 0);
    if (churnA !== churnB) return churnA - churnB;
    const startDiff = (a.lane.startedAt ?? 0) - (b.lane.startedAt ?? 0);
    if (startDiff !== 0) return startDiff;
    return a.lane.id.localeCompare(b.lane.id);
  });

  const minShared = participating.reduce((m, x) => Math.min(m, x.paths.size), Number.POSITIVE_INFINITY);
  const suggestedOrder: SuggestedInspectionItem[] = participating.map(({ lane, base, paths }) => {
    const sorted = [...paths].sort().map(maskSecrets);
    const reason: InspectionOrderReason =
      lane.status === "checked" && paths.size <= minShared
        ? "checked_smaller_surface"
        : paths.size <= minShared
          ? "smaller_overlap"
          : "inspect_after_ready";
    return {
      laneId: lane.id,
      title: maskSecrets(lane.title),
      branch: lane.branch,
      base,
      status: lane.status,
      sharedPathCount: sorted.length,
      sharedPaths: sorted,
      reason,
      advisoryOnly: true,
    };
  });

  return {
    repoRoot,
    advisoryOnly: true,
    provenConflict: false,
    comparedBases,
    differentBases,
    participatingLaneIds: suggestedOrder.map((x) => x.laneId),
    overlaps,
    suggestedOrder,
    unknownLanes: [...unknownMap.values()],
  };
}

// ---- Bounded panel open-state store (sign-out & workspace-switch safe) ---------------------------------------------

const panelOpenByRepo = new Map<string, boolean>();
const panelListeners = changes();

export function getOverlapPanelOpen(repoRoot: string | null | undefined): boolean {
  if (!repoRoot) return false;
  return panelOpenByRepo.get(pathKey(repoRoot)) ?? false;
}

export function setOverlapPanelOpen(repoRoot: string | null | undefined, open: boolean): void {
  if (!repoRoot) return;
  const key = pathKey(repoRoot);
  if ((panelOpenByRepo.get(key) ?? false) === open) return;
  if (!panelOpenByRepo.has(key) && panelOpenByRepo.size >= MAX_OVERLAP_REPOS) {
    const oldest = panelOpenByRepo.keys().next().value;
    if (oldest !== undefined) panelOpenByRepo.delete(oldest);
  }
  panelOpenByRepo.set(key, open);
  panelListeners.emitSnapshot();
}

export function useOverlapPanelOpen(repoRoot: string | null | undefined): boolean {
  return useSyncExternalStore(
    panelListeners.subscribe,
    () => getOverlapPanelOpen(repoRoot),
    () => false,
  );
}

export function clearOverlapPanelState(): void {
  if (panelOpenByRepo.size === 0) return;
  panelOpenByRepo.clear();
  panelListeners.emitSnapshot();
}

onDraftGen(clearOverlapPanelState);
onShopMoved(clearOverlapPanelState);
