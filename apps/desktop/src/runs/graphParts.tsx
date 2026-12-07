// The small pieces a run graph's boxes, dependency rows and detail cards are drawn with: a status icon, a title that
// may break inside a long word, the mark of the model that ran a node, and the PR a node opened. Moved out of
// RunGraph.tsx as they were.
import type { ReactNode } from "react";
import { harnessByName } from "../harness/registry";
import type { NodePr } from "../lib/runs";
import { t } from "../i18n";
import { AgentIcon, ModelIcon, PrIcon } from "../ui";
import { GEOMETRY, titleParts, type Mark, type StatusIcon } from "./boxView";
import { openPr, prLabel, prLink, prState, prText } from "./pr";

const ICONS: Record<StatusIcon | "repair", ReactNode> = {
  check: <path d="M20 6 9 17l-5-5" />,
  x: <path d="M18 6 6 18M6 6l12 12" />,
  dot: (
    // a running node: a spinner, an arc turning on a faint track (runs.css spins `.bx-spin`), so a node at work moves
    <>
      <circle cx="12" cy="12" r="8" strokeWidth="3" opacity="0.2" />
      <path className="bx-spin" d="M12 4a8 8 0 0 1 8 8" strokeWidth="3" />
    </>
  ),
  ring: <circle cx="12" cy="12" r="7.5" />,
  dashed: <circle cx="12" cy="12" r="7.5" strokeDasharray="2.9 3" />,
  alert: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5M12 16.4h.01" />
    </>
  ),
  pause: <path d="M9 6v12M15 6v12" />,
  retry: <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8M21 3v5h-5" />,
  off: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m5.7 5.7 12.6 12.6" />
    </>
  ),
  repair: <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />,
};
/** A node's status as a 12px line icon (a check, a dot, a ring…), in the state's colour. The word beside it says
 *  the same, so the icon itself is hidden from a screen reader unless it carries a label of its own. */
export function StatusGlyph({ icon, label }: { icon: StatusIcon | "repair"; label?: string }) {
  return (
    <svg className="bx-ic" data-icon={icon} viewBox="0 0 24 24" width={GEOMETRY.icon} height={GEOMETRY.icon} fill="none" stroke="currentColor" strokeWidth={icon === "repair" ? 2 : 2.6} strokeLinecap="round" strokeLinejoin="round" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {ICONS[icon]}
    </svg>
  );
}

/** A title that may also break where `titleParts` says (after a "/" or a "_" inside a long word), before the box
 *  falls back to breaking anywhere. */
export const breakable = (title: string): ReactNode[] => titleParts(title).flatMap((part, i) => (i ? [<wbr key={i} />, part] : [part]));

/** The one mark before a node's model: the model maker's (Claude, OpenAI, Gemini…), or the agent CLI's when the
 *  lane went to one and no model is known. A node of which neither is known has none. */
export function NodeMark({ mark }: { mark: Mark | null }) {
  if (!mark) return null;
  return (
    <span className="bx-mk" data-testid="node-mark" data-mark={mark.id} data-kind={mark.kind}>
      {mark.kind === "model" ? (
        <ModelIcon model={mark.model} provider={mark.provider} size={GEOMETRY.mark} />
      ) : (
        // the agent CLI the lane went to, by the one harness registry's id for it (`claude-code` → claude)
        <AgentIcon id={harnessByName(mark.id) ?? mark.id} size={GEOMETRY.mark} />
      )}
    </span>
  );
}

/** The PR a node opened, at the end of its status line: GitHub's state mark in GitHub's colour, then "#2746" in the
 *  muted text colour. A click opens the PR's page in the browser and never selects the node or starts a drag. */
export function NodePrMark({ pr }: { pr: NodePr }) {
  const url = prLink(pr);
  const state = prState(pr);
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return (
    <span
      className={`bx-pr${url ? " link" : ""}`}
      data-testid="node-pr"
      data-state={state}
      data-number={pr.number}
      role={url ? "link" : undefined}
      title={url ? `${prText(pr)} · ${t("pr.onGithub", { pr: prLabel(pr) })}` : prText(pr)}
      onPointerDown={stop}
      onPointerUp={stop}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        openPr(pr);
      }}
    >
      <PrIcon state={state} size={GEOMETRY.icon} />
      <span className="bx-prn">{prLabel(pr)}</span>
    </span>
  );
}
