// Pure helpers for detecting crashed or blank preview frames and preserving non-sensitive form drafts across Reload
// when the iframe document is accessible (same-origin). Cross-origin SecurityErrors are always treated cleanly without
// ever weakening iframe sandbox or referrer policies.
import { maskSecrets, revealHidden } from "../lib/secrets";

export type PreviewCrashReason = "load_error" | "blank" | "crashed";

const MAX_DRAFT_FIELDS = 32;
const MAX_DRAFT_VALUE_CHARS = 2_000;
const SENSITIVE_FIELD_RE = /(password|passwd|secret|token|api[_-]?key|otp|cvv|cvc)/i;

const SAFE_INPUT_TYPES = new Set([
  "",
  "text",
  "search",
  "email",
  "url",
  "tel",
  "number",
  "date",
  "time",
  "datetime-local",
  "month",
  "week",
]);

function fieldKey(el: Element): string {
  return (el.getAttribute("name") || el.getAttribute("id") || "").trim();
}

function isSensitiveField(el: Element): boolean {
  const ac = (el.getAttribute("autocomplete") ?? "").toLowerCase();
  if (ac.includes("password") || ac.includes("cc-") || ac.includes("one-time-code")) return true;
  const key = fieldKey(el);
  if (key && SENSITIVE_FIELD_RE.test(key)) return true;
  if (el.tagName.toLowerCase() === "input") {
    const type = (el.getAttribute("type") ?? "").toLowerCase();
    return !SAFE_INPUT_TYPES.has(type);
  }
  return false;
}

/** Inspect a loaded iframe for explicit browser error pages or a completely blank body.
 *  Returns null on cross-origin SecurityError (cross-origin frames remain sandboxed and healthy). */
export function inspectFrameCrash(iframe: HTMLIFrameElement, _expectedSrc?: string): PreviewCrashReason | null {
  try {
    const doc = iframe.contentDocument;
    if (!doc) return null;
    const url = doc.URL || doc.location?.href || "";
    if (url.startsWith("chrome-error://") || url.startsWith("about:neterror")) {
      return "load_error";
    }
    const body = doc.body;
    if (!body) return "blank";
    const hasChildren = body.children.length > 0;
    const hasText = (body.textContent ?? "").trim().length > 0;
    if (!hasChildren && !hasText) return "blank";
    return null;
  } catch {
    // Cross-origin frame: browser blocks contentDocument by design; treat as healthy.
    return null;
  }
}

/** Capture non-password, non-secret, non-hidden form field values from an accessible preview iframe before Reload,
 *  masking any secret-like tokens in values and storing in a null-prototype map. Returns null when cross-origin or empty. */
export function captureAccessibleFormDrafts(iframe: HTMLIFrameElement | null): Record<string, string> | null {
  if (!iframe) return null;
  try {
    const doc = iframe.contentDocument;
    if (!doc) return null;
    const fields = doc.querySelectorAll("input, textarea, select");
    const drafts = Object.create(null) as Record<string, string>;
    let count = 0;
    for (const el of fields) {
      if (count >= MAX_DRAFT_FIELDS) break;
      if (isSensitiveField(el)) continue;
      const key = fieldKey(el);
      if (!key) continue;
      const val = (el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value;
      if (typeof val !== "string" || val.length === 0) continue;
      const bounded = val.length > MAX_DRAFT_VALUE_CHARS ? val.slice(0, MAX_DRAFT_VALUE_CHARS) : val;
      drafts[key] = revealHidden(maskSecrets(bounded));
      count += 1;
    }
    return count > 0 ? drafts : null;
  } catch {
    return null;
  }
}

function setNativeValue(
  doc: Document,
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
): void {
  const win = doc.defaultView;
  const tag = el.tagName.toLowerCase();
  const proto =
    tag === "textarea"
      ? win?.HTMLTextAreaElement?.prototype
      : tag === "select"
        ? win?.HTMLSelectElement?.prototype
        : win?.HTMLInputElement?.prototype;
  const setter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : undefined;
  if (setter) setter.call(el, value);
  else el.value = value;
}

/** Restore previously captured non-password form drafts into empty matching fields after a healthy Reload using the
 *  iframe's native prototype value setter so controlled inputs observe the restored value. */
export function restoreAccessibleFormDrafts(
  iframe: HTMLIFrameElement | null,
  drafts: Record<string, string> | null,
): boolean {
  if (!iframe || !drafts) return false;
  try {
    const doc = iframe.contentDocument;
    if (!doc) return false;
    const fields = doc.querySelectorAll("input, textarea, select");
    let restored = false;
    for (const el of fields) {
      if (isSensitiveField(el)) continue;
      const key = fieldKey(el);
      if (!key || !Object.prototype.hasOwnProperty.call(drafts, key)) continue;
      const input = el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
      if (input.value) continue;
      setNativeValue(doc, input, drafts[key]);
      try {
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      } catch {
        // Ignore synthetic event dispatch errors in detached documents.
      }
      restored = true;
    }
    return restored;
  } catch {
    return false;
  }
}
