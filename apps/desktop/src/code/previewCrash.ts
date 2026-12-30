// Pure helpers for detecting crashed or blank preview frames and preserving non-sensitive form drafts across Reload
// when the iframe document is accessible (same-origin). Cross-origin SecurityErrors are always treated cleanly without
// ever weakening iframe sandbox or referrer policies.

export type PreviewCrashReason = "load_error" | "blank" | "crashed";

const MAX_DRAFT_FIELDS = 32;
const MAX_DRAFT_VALUE_CHARS = 2_000;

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

function isSensitiveField(el: Element): boolean {
  const ac = (el.getAttribute("autocomplete") ?? "").toLowerCase();
  if (ac.includes("password") || ac.includes("cc-") || ac.includes("one-time-code")) return true;
  if (el.tagName.toLowerCase() === "input") {
    const type = (el.getAttribute("type") ?? "").toLowerCase();
    return !SAFE_INPUT_TYPES.has(type);
  }
  return false;
}

function fieldKey(el: Element): string {
  return (el.getAttribute("name") || el.getAttribute("id") || "").trim();
}

/** Inspect a loaded iframe for explicit browser error pages or a completely blank body.
 *  Returns null on cross-origin SecurityError (cross-origin frames remain sandboxed and healthy). */
export function inspectFrameCrash(iframe: HTMLIFrameElement, expectedSrc: string): PreviewCrashReason | null {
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
    if (expectedSrc.startsWith("http://") && url === "about:blank" && !hasChildren && !hasText) {
      return "blank";
    }
    return null;
  } catch {
    // Cross-origin frame: browser blocks contentDocument by design; treat as healthy.
    return null;
  }
}

/** Capture non-password, non-hidden form field values from an accessible preview iframe before Reload.
 *  Returns null when cross-origin, empty, or inaccessible. */
export function captureAccessibleFormDrafts(iframe: HTMLIFrameElement | null): Record<string, string> | null {
  if (!iframe) return null;
  try {
    const doc = iframe.contentDocument;
    if (!doc) return null;
    const fields = doc.querySelectorAll("input, textarea, select");
    const drafts: Record<string, string> = {};
    let count = 0;
    for (const el of fields) {
      if (count >= MAX_DRAFT_FIELDS) break;
      if (isSensitiveField(el)) continue;
      const key = fieldKey(el);
      if (!key) continue;
      const val = (el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value;
      if (typeof val !== "string" || val.length === 0) continue;
      drafts[key] = val.length > MAX_DRAFT_VALUE_CHARS ? val.slice(0, MAX_DRAFT_VALUE_CHARS) : val;
      count += 1;
    }
    return count > 0 ? drafts : null;
  } catch {
    return null;
  }
}

/** Restore previously captured non-password form drafts into empty matching fields after a healthy Reload.
 *  Returns true if at least one field was restored. */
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
      input.value = drafts[key];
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
