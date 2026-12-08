// The picker contract and limits are adapted from Paradev, MIT, Copyright (c) 2025-2026 Superset Inc.
// paradevai/paradev at 3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c, shared/browser-design-mode.ts
// and main/lib/browser/design-mode-payload.ts. Manut AI rejects malformed or oversized messages outright.
// The picker's whole contract and the checks on what the preview's page sends, with nothing that keeps a note: the lane's pane in the main
// window and in the lane's own window (item 163h) both read a pick through these, so a frame and its origin are judged by one set of rules.
import policy from "./designModePolicy.json";
import { framePlan, type FrameHere } from "./previewFrame";
import { maskSecrets } from "../lib/secrets";
import { t } from "../i18n";
import { cutQuote, quoteLines } from "../chat/box/quote";

export { policy as DESIGN_POLICY };
const ARIA = ["aria-label", "aria-labelledby", "aria-describedby", "aria-hidden", "aria-expanded", "aria-pressed"];
const ATTRIBUTES = [...policy.safeAttributes, ...ARIA];
export interface DesignPick {
  type: string;
  tag: string;
  text: string;
  attributes: Record<string, string>;
  styles: Record<string, string>;
  component: string | null;
}

/** Only public addresses go into the frame name. They grant no privilege; both message boundaries check again. */
export function designFrameName(src: string, parentOrigin: string): string {
  return policy.framePrefix + JSON.stringify({ src, parentOrigin });
}

/** Redact before shortening, including the part after the visible cap. This mirrors the guest's conservative policy. */
function designText(value: string, max: number): string {
  if (value.length > policy.scanMax || policy.secretPatterns.some((s) => value.toLowerCase().includes(s)) || /data:|\bbearer\s+\S+|[A-Za-z0-9_+/-]{24,}/i.test(value)) return "[redacted]";
  const masked = maskSecrets(value);
  if (masked !== value) return "[redacted]";
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, " ").slice(0, max);
}
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every((k) => Object.prototype.hasOwnProperty.call(v, k));

function attributes(raw: Record<string, unknown>): Record<string, string> | null {
  if (Object.keys(raw).length > policy.attributesMax) return null;
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw)) {
    const max = name === "class" ? policy.classMax : policy.attributeMax;
    if (!ATTRIBUTES.includes(name) || !str(value, max)) return null;
    if (["href", "src", "action"].includes(name) && value) {
      try {
        const url = new URL(value);
        if (!["http:", "https:"].includes(url.protocol)) return null;
        url.username = ""; url.password = ""; url.search = ""; url.hash = "";
        result[name] = designText(url.href, max);
      } catch { return null; }
    } else result[name] = designText(value, max);
  }
  return result;
}

/** A single bounded JSON string with exactly the advertised fields. No HTML, props, screenshot, URL or extra authority. */
export function parseDesignPick(raw: unknown): DesignPick | null {
  if (!str(raw, policy.messageMax)) return null;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return null; }
  if (!object(v) || !exact(v, ["type", "tag", "text", "attributes", "styles", "component"]) || v.type !== policy.selection ||
      !str(v.tag, policy.tagMax) || !/^[a-z][a-z0-9-]*$/.test(v.tag) || !str(v.text, policy.textMax) ||
      !(v.component === null || str(v.component, policy.componentMax)) || !object(v.attributes) || !object(v.styles) || !exact(v.styles, policy.styles)) return null;
  const attrs = attributes(v.attributes);
  if (!attrs) return null;
  const styles: Record<string, string> = {};
  for (const name of policy.styles) {
    const value = v.styles[name];
    if (!str(value, policy.styleMax)) return null;
    styles[name] = designText(value, policy.styleMax);
  }
  return { type: policy.selection, tag: v.tag, text: designText(v.text, policy.textMax), attributes: attrs, styles,
    component: v.component === null ? null : designText(v.component, policy.componentMax) };
}

/** Exact `http(s)` origin for a preview frame address, or null for malformed, opaque (`"null"`), credential-bearing, or non-http(s) URLs. */
function designOrigin(src: string): string | null {
  try {
    const url = new URL(src);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) return null;
    return url.origin && url.origin !== "null" ? url.origin : null;
  } catch {
    return null;
  }
}

/** Window identity and exact origin are checked before parsing text from the untrusted preview. */
export function designMessage(event: Pick<MessageEvent, "source" | "origin" | "data">, frame: Window | null, src: string, here: FrameHere): DesignPick | null {
  if (!frame || event.source !== frame || !("src" in framePlan(src, here))) return null;
  const origin = designOrigin(src);
  if (!origin || event.origin !== origin) return null;
  return parseDesignPick(event.data);
}

/** A message event while Design is `armed`: nothing when it is not, else what `designMessage` allows. A page that posts when the
 *  person has not asked for a pick is ignored, whoever it claims to be. */
export function designArrival(armed: boolean, event: Pick<MessageEvent, "source" | "origin" | "data">, frame: Window | null, src: string, here: FrameHere): DesignPick | null {
  return armed ? designMessage(event, frame, src, here) : null;
}

/** Tell the preview's own window that Design is on or off. The target is the preview's exact `http(s)` origin, never "*" or an
 *  opaque `"null"` origin, so a frame that has since gone to another address or non-http(s) scheme is told nothing. */
export function sendDesignControl(frame: Pick<Window, "postMessage"> | null | undefined, src: string | null, enabled: boolean): void {
  if (!frame || !src) return;
  const origin = designOrigin(src);
  if (!origin) return;
  frame.postMessage(JSON.stringify({ type: policy.control, enabled }), origin);
}

/** What a chip quotes of a pick, before the box cuts it at 3,000 characters: one sentence saying it is the page's words and
 *  gives no permission, then the pick as JSON. The panel shows the same text, so the person reads what will go. The name, the
 *  component and the text come first, so a cut, when a page has long attributes, takes the least useful part. */
export function designQuote(pick: DesignPick): string {
  const { tag, component, text, attributes, styles } = pick;
  return `${t("lane.design.context")}\n${JSON.stringify({ tag, component, text, attributes, styles })}`;
}

/** What a picked element and the person's note become as words in the lane's box, in the lane's own window, where there is no chip to hold
 *  them: the quote the chip would carry, as quoted lines, and the note after it, in the form a chip goes out in. They are the box's
 *  ordinary text, which the person reads, edits and sends when they choose; adding them sends nothing. */
export function designNoteText(pick: DesignPick, note: string): string {
  const { quote, more } = cutQuote(designQuote(pick));
  return quoteLines({ quote, more, note: note.replace(/\s+/g, " ").trim().slice(0, 500) });
}
