// Practice's per-workspace answer style store (item 237x, Settings › How Manut answers): keeps tone, length and bounded
// instructions per workspace so owners can try Settings › How Manut answers without an API and see those choices flow
// straight into Manut's prompt (`buddyPrompt` in `@manut/agent-prompts`).
//
// Durable Practice workspaces (such as `OWN_SHOP`) persist to localStorage and verify read-back so a full or refused
// storage surfaces "Couldn't save" rather than silently dropping changes. Ephemeral Practice workspaces (`practice:made-*`)
// stay in memory for the session, and Noi Photography (`HELPED_SHOP`) exposes Noi's read-only workspace style while
// refusing writes with `owner_only`.
import { maskSecrets } from "@manut/mask-secrets";
import { t } from "../../i18n";
import {
  checkAnswerInstructions,
  DEFAULT_ANSWER_STYLE,
  isAnswerLength,
  isAnswerTone,
  MAX_ANSWER_INSTRUCTIONS_CHARS,
  validateAnswerStyle,
  validateAnswerStylePatch,
  type AnswerStyle,
  type WorkspaceAnswerStyle,
} from "../answerStyle";
import { OpError } from "./host";
import { MADE_SHOP } from "./shops";

export const ANSWER_STYLE_STORAGE_PREFIX = "manut.answers.v1:";

type StoredEntry = AnswerStyle & { at: number | null };
type StorageLike = Pick<Storage, "getItem" | "setItem">;

const HELPED_STYLE: StoredEntry = {
  tone: "formal",
  length: "short",
  instructions: "Address clients politely by name.",
  at: 1,
};

function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function parseStored(raw: string | null): StoredEntry | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    if (!isAnswerTone(parsed.tone) || !isAnswerLength(parsed.length) || typeof parsed.instructions !== "string") return null;
    const checked = validateAnswerStyle(parsed);
    if (!checked.ok) return null;
    const at = parsed.at === null || (typeof parsed.at === "number" && Number.isFinite(parsed.at)) ? parsed.at : null;
    return { ...checked.style, at };
  } catch {
    return null;
  }
}

/** Synchronously reads a durable Practice workspace's persisted answer style when available (for initial SSR/render). */
export function readStoredPracticeAnswerStyle(
  shop: string,
  storage: StorageLike | null = browserStorage(),
): StoredEntry | null {
  if (!storage || shop.startsWith(MADE_SHOP)) return null;
  try {
    return parseStored(storage.getItem(`${ANSWER_STYLE_STORAGE_PREFIX}${shop}`));
  } catch {
    return null;
  }
}

export class PracticeAnswerStyle {
  private readonly kept = new Map<string, StoredEntry>();
  private readonly ownShop: string;
  private readonly helpedShop: string;
  private readonly injectedStorage: StorageLike | null | undefined;

  constructor(ownShop: string, helpedShop: string, boot: number, storage?: StorageLike | null) {
    this.ownShop = ownShop;
    this.helpedShop = helpedShop;
    this.injectedStorage = storage;
    this.kept.set(helpedShop, { ...HELPED_STYLE, at: Math.max(1, boot - 7 * 24 * 3600) });
    const savedOwn = readStoredPracticeAnswerStyle(ownShop, this.activeStorage());
    if (savedOwn) this.kept.set(ownShop, savedOwn);
  }

  private activeStorage(): StorageLike | null {
    return this.injectedStorage === undefined ? browserStorage() : this.injectedStorage;
  }

  /** Whether `shop` is a durable Practice workspace whose saves must persist to storage (unless storage was explicitly
   *  disabled via `null` in memory-only tests). */
  private isDurable(shop: string): boolean {
    return shop === this.ownShop && !shop.startsWith(MADE_SHOP) && this.injectedStorage !== null;
  }

  /** Reads `shop`'s answer style, refreshing durable storage when present so external/reloaded writes or cleared storage are reflected. */
  read(shop: string, editable: boolean): WorkspaceAnswerStyle {
    const store = this.activeStorage();
    if (this.isDurable(shop) && store) {
      // A read that throws says nothing about the stored record, so the kept entry stays; only a read that answers (a value or
      // nothing) refreshes it, as `set` does.
      let raw: string | null | undefined;
      try {
        raw = store.getItem(`${ANSWER_STYLE_STORAGE_PREFIX}${shop}`);
      } catch {
        raw = undefined;
      }
      if (raw !== undefined) {
        const stored = parseStored(raw);
        if (stored) this.kept.set(shop, stored);
        else this.kept.delete(shop);
      }
    }
    const entry = this.kept.get(shop) ?? { ...DEFAULT_ANSWER_STYLE, at: null };
    return { shop, tone: entry.tone, length: entry.length, instructions: entry.instructions, editable, at: entry.at };
  }

  /** Validates, masks secrets, and saves `input` for `shop`, requiring durable storage read-back so unavailable or
   *  refused storage throws `storage_refused` instead of silently succeeding in memory alone. */
  set(shop: string, input: { tone?: unknown; length?: unknown; instructions?: unknown }, now: number): WorkspaceAnswerStyle {
    if (shop === this.helpedShop) throw new OpError("owner_only", t("ans.err.ownerOnly"));
    const patched = validateAnswerStylePatch(input);
    if (!patched.ok) {
      if (patched.reason === "too_long") {
        throw new OpError("too_long", t("ans.err.tooLong", { max: MAX_ANSWER_INSTRUCTIONS_CHARS }));
      }
      if (patched.reason === "weakens_approvals") {
        throw new OpError("weakens_approvals", t("ans.err.weakensApprovals"));
      }
      throw new OpError("invalid_request", t("rt.change.refused"));
    }
    // Mask pasted secrets before saving to localStorage or memory so credentials are never persisted verbatim.
    let instructions = patched.patch.instructions;
    if (instructions !== undefined) {
      const masked = checkAnswerInstructions(maskSecrets(instructions));
      if (!masked.ok) {
        if (masked.reason === "too_long") {
          throw new OpError("too_long", t("ans.err.tooLong", { max: MAX_ANSWER_INSTRUCTIONS_CHARS }));
        }
        if (masked.reason === "weakens_approvals") {
          throw new OpError("weakens_approvals", t("ans.err.weakensApprovals"));
        }
        throw new OpError("invalid_request", t("rt.change.refused"));
      }
      instructions = masked.instructions;
    }
    // A read that throws is not "nothing stored": merging onto defaults would overwrite the saved fields this patch did not
    // name, so a durable save is refused until the stored record can be read (a missing record still merges onto defaults).
    // The record is read once and that one answer is the merge base, so a second read that fails cannot slip in between.
    if (this.isDurable(shop)) {
      const store = this.activeStorage();
      if (store) {
        let raw: string | null;
        try {
          raw = store.getItem(`${ANSWER_STYLE_STORAGE_PREFIX}${shop}`);
        } catch {
          throw new OpError("storage_refused", t("set.saveNotKept"));
        }
        const stored = parseStored(raw);
        if (stored) this.kept.set(shop, stored);
        else this.kept.delete(shop);
      }
    }
    // Merge onto what is kept now, so a field this save did not name keeps its stored value.
    const current = this.kept.get(shop) ?? { ...DEFAULT_ANSWER_STYLE, at: null };
    const checked = {
      style: {
        tone: patched.patch.tone ?? current.tone,
        length: patched.patch.length ?? current.length,
        instructions: instructions ?? current.instructions,
      },
    };
    const next: StoredEntry = { ...checked.style, at: now };
    if (this.isDurable(shop)) {
      const store = this.activeStorage();
      if (!store) throw new OpError("storage_refused", t("set.saveNotKept"));
      const storageKey = `${ANSWER_STYLE_STORAGE_PREFIX}${shop}`;
      const serialized = JSON.stringify(next);
      try {
        store.setItem(storageKey, serialized);
        if (store.getItem(storageKey) !== serialized) {
          throw new OpError("storage_refused", t("set.saveNotKept"));
        }
      } catch (error) {
        if (error instanceof OpError) throw error;
        throw new OpError("storage_refused", t("set.saveNotKept"));
      }
    }
    this.kept.set(shop, next);
    return { shop, ...next, editable: true };
  }

  /** Returns the workspace's answer style for `buddyPrompt` once configured (or undefined when untouched at defaults). */
  forPrompt(shop: string): AnswerStyle | undefined {
    const entry = this.read(shop, shop !== this.helpedShop);
    if (entry.at === null) return undefined;
    return { tone: entry.tone, length: entry.length, instructions: entry.instructions };
  }
}
