// Multi-job canvas tabs when one chat holds two or more jobs (item 325b; docs/design/redesign/flows/team.md, "Watch a
// job": "Two jobs in one chat: tabs on the canvas, the working one first"). Pure helpers kept out of CanvasHost so tab
// extraction, ordering and keyboard navigation are tested without mounting the whole app.
import type { JobStage } from "../runtime/mission";
import type { CanvasRef } from "../state/types";

/** Maximum job tabs shown at once for a single chat, keeping the header readable when a long chat spans many jobs. */
export const CANVAS_TABS_MAX = 8;

export interface CanvasTabRef {
  id: string;
  kind: CanvasRef["kind"];
  who?: string;
}

export interface CanvasTabMeta {
  title: string;
  stage: JobStage;
  bot?: string;
}

export interface CanvasTab extends CanvasTabRef {
  title: string | null;
  stage: JobStage | null;
  bot?: string;
}

export type ChatJobLike = { readonly job?: { readonly id: string; readonly draft: boolean; readonly who?: string } } | { readonly kind: string };

/** Extracts distinct jobs referenced by messages in a chat, keeping the latest `draft` flag for any repeated job id and
 *  capping to the newest `CANVAS_TABS_MAX` entries. */
export function chatJobRefs(items: readonly ChatJobLike[]): CanvasTabRef[] {
  const byId = new Map<string, CanvasTabRef>();
  for (const item of items) {
    if (!("job" in item) || !item.job) continue;
    // Re-inserting moves a re-mentioned job to the newest position and keeps its latest view kind.
    byId.delete(item.job.id);
    byId.set(item.job.id, {
      id: item.job.id,
      kind: item.job.draft ? "draft" : "job",
      ...(item.job.who ? { who: item.job.who } : {}),
    });
  }
  const all = [...byId.values()];
  return all.length > CANVAS_TABS_MAX ? all.slice(all.length - CANVAS_TABS_MAX) : all;
}

/** Rank for tab ordering: working jobs first, then waiting or paused jobs, then ended or unknown jobs. */
function stageRank(stage: JobStage | null): number {
  if (stage === "working" || stage === "approved") return 0;
  if (stage === "proposed" || stage === "paused") return 1;
  return 2;
}

/** Orders a chat's canvas tabs with working jobs first, preserving chat order within each group. */
export function orderCanvasTabs(refs: readonly CanvasTabRef[], meta: Readonly<Record<string, CanvasTabMeta>>): CanvasTab[] {
  return refs
    .map((ref, index) => {
      const known = meta[ref.id];
      return { tab: { ...ref, title: known?.title ?? null, stage: known?.stage ?? null, ...(known?.bot ? { bot: known.bot } : {}) }, index };
    })
    .sort((a, b) => stageRank(a.tab.stage) - stageRank(b.tab.stage) || a.index - b.index)
    .map((entry) => entry.tab);
}

/** Next focused tab index for WAI-ARIA tablist keys (ArrowLeft, ArrowRight, Home, End), wrapping at the ends. */
export function nextTabIndex(current: number, total: number, key: string): number | null {
  if (total <= 0) return null;
  if (key === "ArrowRight") return (current + 1) % total;
  if (key === "ArrowLeft") return (current - 1 + total) % total;
  if (key === "Home") return 0;
  if (key === "End") return total - 1;
  return null;
}
