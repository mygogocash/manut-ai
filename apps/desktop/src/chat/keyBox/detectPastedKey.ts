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

/** Checks pasted text for any AI provider key shape from `@manut/model-catalog` or secret recognized by `maskSecrets`.
 *  Pure and local: nothing leaves the computer. */
export function detectPastedApiKey(text: string, catalog: Catalog = CATALOG): PastedKeyMatch {
  if (!text) return { detected: false, maskedText: text };
  const masked = maskSecrets(text);
  const tokens = text.split(/[\s"'`<>()[\]{},;]+/).filter((tok) => tok.length >= MIN_KEY_LENGTH);

  let provider: string | undefined;
  let catalogHit = false;
  let maskedOut = masked;

  for (const raw of tokens) {
    // Strip trailing sentence punctuation without losing dots inside `AQ.` keys.
    const tok = raw.replace(/[.!?:]+$/, "");
    if (tok.length < MIN_KEY_LENGTH) continue;
    const det = detectKeyPrefix(tok, catalog);
    if (det.kind === "certain" || det.kind === "refused") {
      catalogHit = true;
      provider ??= det.provider;
      maskedOut = maskedOut.replaceAll(tok, MASK);
    } else if (det.kind === "uncertain" && /[A-Z0-9]/.test(tok.slice(3)) && /^[A-Za-z0-9_.-]+$/.test(tok)) {
      catalogHit = true;
      maskedOut = maskedOut.replaceAll(tok, MASK);
    }
  }

  const detected = catalogHit || masked !== text;
  return { detected, ...(provider ? { provider } : {}), maskedText: maskedOut };
}
