// Chat paste guard key detector (S11, item 396): catches API keys before they enter a chat draft, storage, or send.
import { CATALOG, detectKeyPrefix, MIN_KEY_LENGTH, type Catalog } from "@manut/model-catalog";
import { MASK, maskSecrets } from "../../lib/secrets";

export interface PastedKeyMatch {
  detected: boolean;
  /** Provider id when a certain prefix identified one company; undefined when uncertain or generic secret. */
  provider?: string;
  /** Text with all detected keys/secrets hidden by `maskSecrets` (`••••`). */
  maskedText: string;
}

const TOKEN_RE = /[^\s"'`<>()[\]{},;=:]+/g;

/** Checks pasted text for any AI provider key shape from `@manut/model-catalog` or secret recognized by `maskSecrets`.
 *  Pure, local, and linear-time in a single pass: nothing leaves the computer. */
export function detectPastedApiKey(text: string, catalog: Catalog = CATALOG): PastedKeyMatch {
  if (!text) return { detected: false, maskedText: text };
  const masked = maskSecrets(text);
  let provider: string | undefined;
  let catalogHit = false;

  // Single linear pass over non-delimiter tokens; replace any catalog-matched token not already masked.
  const maskedOut = masked.replace(TOKEN_RE, (raw) => {
    if (raw.length < MIN_KEY_LENGTH) return raw;
    const stripped = raw.replace(/[.!?:]+$/, "");
    if (stripped.length < MIN_KEY_LENGTH) return raw;
    const suffix = raw.slice(stripped.length);
    const det = detectKeyPrefix(stripped, catalog);
    if (det.kind === "certain" || det.kind === "refused") {
      catalogHit = true;
      provider ??= det.provider;
      return `${MASK}${suffix}`;
    }
    if (det.kind === "uncertain" && /[A-Z0-9]/.test(stripped.slice(3)) && /^[A-Za-z0-9_.-]+$/.test(stripped)) {
      catalogHit = true;
      return `${MASK}${suffix}`;
    }
    return raw;
  });

  // Also check original tokens to report `provider` when `maskSecrets` already hid a known provider key.
  if (!provider && masked !== text) {
    for (const m of text.matchAll(TOKEN_RE)) {
      const stripped = m[0].replace(/[.!?:]+$/, "");
      if (stripped.length < MIN_KEY_LENGTH) continue;
      const det = detectKeyPrefix(stripped, catalog);
      if (det.kind === "certain" || det.kind === "refused") {
        provider = det.provider;
        break;
      }
    }
  }

  const detected = catalogHit || masked !== text;
  return { detected, ...(provider ? { provider } : {}), maskedText: maskedOut };
}
