// Dedicated palette helper for lane attention filtering, next/prev jumping, and return-in-context (UX E05, #1119).
// Kept in its own module so `palette/registry.ts` only needs a 2-line import/spread and stays conflict-free with peers.
import { getDraft, setDraft } from "../app/drafts";
import { t } from "../i18n";
import type { ActionDef, PaletteCtx, Row } from "../palette/registry";
import { getSessions } from "../sessions/sessions";
import { savedAt, unsavedIn } from "./editBuffers";
import { classifyLaneAttention, stepAttentionIndex } from "./laneAttention";
import { laneMarkOf } from "./laneMark";
import { peekReturnContext, popReturnContext, pushReturnContext, restoreReturnContext } from "./returnContext";

function scrollContainer(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  return document.querySelector<HTMLElement>(".mpage-body, .chat-body, .msgs");
}

function captureCurrentContext(fromLaneId: string | null, fromLabel: string): void {
  const scroller = scrollContainer();
  const active = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
  let draftText: string | null = null;
  if (fromLaneId) {
    try {
      const key = getSessions().chatKey(fromLaneId);
      const draft = key ? getDraft(key) : null;
      if (draft && draft.length > 0) draftText = draft;
    } catch {
      // ignore outside initialized session store (e.g., unit tests)
    }
  }
  pushReturnContext({
    fromLaneId,
    fromLabel,
    filePath: null,
    selection: null,
    scrollTop: scroller?.scrollTop ?? 0,
    draftText,
    focusTestId: active?.dataset?.testid ?? null,
  });
}

/** Enrich palette lane rows with explicit scope, attention reasons and freshness keywords (waiting, failed, stale). */
export function attentionLaneRows(c: PaletteCtx): Row[] {
  const rows = c.lanes?.rows ?? [];
  const now = Date.now();
  const titleCounts = new Map<string, number>();
  for (const r of rows) {
    const key = r.title.trim().toLowerCase();
    titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1);
  }
  return rows.map((r) => {
    const bufferDir = r.dir ?? r.worktree ?? r.folder ?? null;
    const hit = classifyLaneAttention(r, {
      now,
      unsaved: unsavedIn(bufferDir),
      savedAt: savedAt(bufferDir),
      projectRoot: r.folder ?? r.dir ?? null,
      duplicateTitle: (titleCounts.get(r.title.trim().toLowerCase()) ?? 0) > 1,
    });
    const hintParts = [hit.reasonText, hit.duplicateTitle ? hit.scopeLabel : r.branch?.name].filter(Boolean);
    const hint = hintParts.length ? hintParts.join(" · ") : r.branch?.name;
    const keywords = [
      ...(hint ? [hint] : []),
      ...(hit.reasonText ? [hit.reasonText] : []),
      ...(r.branch ? [r.branch.name] : []),
      ...(hit.scopeLabel ? [hit.scopeLabel] : []),
      ...(hit.needsAttention ? ["attention", "blocked"] : []),
      ...(hit.reasons.includes("waiting") ? ["waiting", "needs you"] : []),
      ...(hit.reasons.some((x) => x.startsWith("failed")) ? ["failed", "error"] : []),
      ...(hit.staleLocal ? ["stale", "stale local", "freshness"] : []),
    ];
    return {
      id: `lane:${r.id}`,
      label: r.title,
      hint,
      keywords,
      lane: laneMarkOf(r.status, r.notLooked, null, r.passed),
      run: () => {
        if (c.lanes?.current !== r.id) {
          const from = c.lanes?.current ? rows.find((x) => x.id === c.lanes?.current) : null;
          captureCurrentContext(c.lanes?.current ?? null, from?.title ?? c.lanes?.current ?? t("menu.code"));
        }
        c.lanes!.open(r.id);
      },
    };
  });
}

function jumpAttention(c: PaletteCtx, delta: 1 | -1): void {
  const lanes = c.lanes;
  if (!lanes || !lanes.rows.length) return;
  const now = Date.now();
  const flagged = lanes.rows.filter((r) => {
    const dir = r.dir ?? r.worktree ?? r.folder ?? null;
    return classifyLaneAttention(r, { now, unsaved: unsavedIn(dir), savedAt: savedAt(dir) }).needsAttention;
  });
  const pool = flagged.length ? flagged : lanes.rows;
  const at = pool.findIndex((r) => r.id === lanes.current);
  const nextIdx = stepAttentionIndex(pool.length, at, delta);
  const target = pool[nextIdx];
  if (!target) return;
  if (lanes.current !== target.id) {
    const from = lanes.current ? lanes.rows.find((r) => r.id === lanes.current) : null;
    captureCurrentContext(lanes.current ?? null, from?.title ?? lanes.current ?? t("menu.code"));
  }
  lanes.open(target.id);
}

/** Palette actions for jumping to the next/previous lane needing attention and returning to the prior context. */
export const LANE_ATTENTION_ACTIONS: ActionDef[] = [
  {
    id: "lane-attention-next",
    elsewhere: "lane-attention-next",
    offer: (c) =>
      c.lanes?.rows.length
        ? [{ id: "do:lane-attention-next", label: t("lane.attention.nextCmd"), icon: "chevron-right", run: () => jumpAttention(c, 1) }]
        : [],
  },
  {
    id: "lane-attention-prev",
    elsewhere: "lane-attention-prev",
    offer: (c) =>
      c.lanes?.rows.length
        ? [{ id: "do:lane-attention-prev", label: t("lane.attention.prevCmd"), icon: "chevron-left", run: () => jumpAttention(c, -1) }]
        : [],
  },
  {
    id: "lane-attention-return",
    elsewhere: "lane-attention-return",
    offer: (c) => {
      const snap = peekReturnContext();
      if (!snap || !c.lanes) return [];
      return [
        {
          id: "do:lane-attention-return",
          label: t("lane.attention.returnTo", { place: snap.fromLabel }),
          icon: "rotate-ccw",
          run: () => {
            const popped = popReturnContext();
            if (!popped) return;
            restoreReturnContext(popped, {
              openLane: (id) => c.lanes!.open(id),
              openCode: () => c.openPage("code"),
              restoreDraft: (laneId, text) => {
                try {
                  const key = getSessions().chatKey(laneId);
                  if (key) setDraft(key, text);
                } catch {
                  // ignore outside initialized session store
                }
              },
              getScrollElement: scrollContainer,
              root: typeof document !== "undefined" ? document : null,
            });
          },
        },
      ];
    },
  },
];
