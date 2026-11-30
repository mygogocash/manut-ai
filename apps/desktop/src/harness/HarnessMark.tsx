// A harness's official mark (`<HarnessMark id/>`), a Hermes child's mark with its model's maker as a small second
// mark (`<HarnessFace/>`), and a row of marks for everyone working on a thread (`<HarnessStack/>`, "+N" past `max`).
// Marks come from the one registry (./registry) through AgentIcon: each harness's own published logo, or its monogram
// when none is published; an unknown harness gets the neutral mark, never a company's logo.
import type { CSSProperties } from "react";
import { AgentIcon } from "../ui/AgentIcon";
import { ModelIcon } from "../ui/ModelIcon";

import { harness, harnessOf, type HarnessFacts, type HarnessId } from "./registry";
import "./harness.css";

export function HarnessMark({ id, size = 14, style }: { id: HarnessId | string; size?: number; style?: CSSProperties }) {
  const h = harness(id);
  if (h.id === "generic")
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="hn-mk hn-generic" data-harness={h.id} style={style}>
        <rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" strokeWidth="1.6" opacity="0.6" />
        <circle cx="12" cy="12" r="2.6" fill="currentColor" opacity="0.6" />
      </svg>
    );
  return (
    <span className="hn-mk" data-harness={h.id} title={h.label} style={{ width: size, height: size, ...style }}>
      <AgentIcon id={h.id} title={h.label} size={size} />
    </span>
  );
}

/** The face of a working agent: its harness mark; a Hermes child also wears its model's maker mark on the corner. */
export function HarnessFace({ facts, size = 28 }: { facts: HarnessFacts; size?: number }) {
  const who = harnessOf(facts);
  const small = Math.max(10, Math.round(size * 0.46));
  return (
    <span className="hn-face" data-testid="harness-face" data-harness={who.harness} data-model-mark={who.modelMark ?? undefined} style={{ width: size, height: size }}>
      <HarnessMark id={who.harness} size={size} />
      {who.harness === "hermes" && who.modelMark && (
        <span className="hn-model" data-testid="harness-model-mark" style={{ width: small, height: small }}>
          <ModelIcon model={facts.model ?? undefined} provider={facts.provider ?? undefined} size={small - 2} />
        </span>
      )}
    </span>
  );
}
