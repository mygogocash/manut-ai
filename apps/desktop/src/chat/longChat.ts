// Pure helpers for desktop Manut/Buddy long-chat controls:
// - Honest context fullness purely from in-memory chat history (ZERO storage schema changes, ZERO fake token guesses)
// - Bounded, secret-masked transcript preparation for explicit user-triggered "Make shorter" summaries
// - Carried summary context block matching `carry.ts`'s `splitSent` / `bareText` contract
import { t } from "../i18n";
import { maskSecrets, revealHidden } from "../lib/secrets";
import type { RuntimeKind } from "../runtime/adapter";
import { MAX_CHAT_TEXT, MAX_THREAD_MESSAGES } from "../runtime/http/chat";
import {
  isOwnKeyProvider,
  isOmittedOwnKeyReply,
  ownKeyWindowCutoffId,
  SEND_BYTES,
  SEND_MAX_MESSAGES,
  type AiChoice,
  type OwnKeyWindowLine,
} from "../runtime/ownKey";
import type { ChatItem } from "../state/store";
import { firstWords } from "./box/carry";
import { CONTEXT_MAX, cutTo } from "./box/threadContext";
import { stripMessageForFreeTier } from "./keyBox/freeGeminiGuard";
import type { TurnEnd } from "./parts/turnEnd";

/** Show the calm fullness control once a chat reaches 25% of its context window or message limit, keeping empty/short chats uncluttered. */
export const LONG_CHAT_SHOW_PCT = 25;

/** Byte budget reserved for the masked transcript inside an own-key summarization request (well under `SEND_BYTES = 150_000`). */
const OWN_KEY_SHORTEN_MAX_BYTES = 60_000;
const SUMMARY_TITLE_MAX = 120;
const STRIP_CONTROLS = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g;
const utf8 = new TextEncoder();

export interface OwnKeyContextFullness {
  kind: "own_key";
  /** Percentage full (0-100), taken as the higher of byte share and message share. */
  pct: number;
  /** JSON bytes across the kept send window. */
  usedBytes: number;
  maxBytes: number;
  /** Messages kept in the send window. */
  usedMessages: number;
  /** Total eligible completed-turn messages before budget trimming. */
  totalMessages: number;
  maxMessages: number;
  /** True once earlier turns are already outside what Manut reads on the next send. */
  trimmed: boolean;
}

export interface ConnectedContextFullness {
  kind: "connected";
  /** Percentage full (0-100) against `MAX_THREAD_MESSAGES`. */
  pct: number;
  usedMessages: number;
  maxMessages: number;
  /** True once the conversation reached the thread message limit. */
  trimmed: boolean;
}

export type ChatContextFullness = OwnKeyContextFullness | ConnectedContextFullness;

export function connectedContextFullness(messageCount: number): ConnectedContextFullness {
  const usedMessages = Math.max(0, Math.floor(Number.isFinite(messageCount) ? messageCount : 0));
  const maxMessages = MAX_THREAD_MESSAGES;
  const pct = Math.max(0, Math.min(100, Math.round((usedMessages / maxMessages) * 100)));
  return {
    kind: "connected",
    pct,
    usedMessages,
    maxMessages,
    trimmed: usedMessages >= maxMessages,
  };
}

/** Whether the calm fullness pill should be shown (hidden on empty/short chats to avoid clutter). */
export function shouldShowLongChat(fullness: ChatContextFullness | null): boolean {
  return fullness !== null && (fullness.trimmed || fullness.pct >= LONG_CHAT_SHOW_PCT);
}

/** Visual tone for the fullness indicator: calm below 75%, warn 75-94%, full at 95%+ or once trimmed. */
export function fullnessTone(fullness: ChatContextFullness): "calm" | "warn" | "full" {
  if (fullness.trimmed || fullness.pct >= 95) return "full";
  if (fullness.pct >= 75) return "warn";
  return "calm";
}

/** Resolves the active own-key provider/connection id for a desktop Manut/Buddy chat, or null when the chat does not
 *  currently run through a person's own key. Shared by `Timeline`, `LongChatBar`, and `runOwnKeyShorten` so indicator,
 *  window divider, and summary provider selection (including free-tier privacy guards in `runtime: "auto"`) always agree. */
export function activeOwnKeyProvider(
  botName: string,
  botProvider: string,
  chatProvider: string | undefined,
  boxAgent: string | undefined,
  buddyBoxAgent: string | undefined,
  recentRoute: string | undefined,
  choice: AiChoice,
  kind: RuntimeKind | null,
): string | null {
  if (kind !== "mock") return null;
  if (botName !== "buddy" && !botName.startsWith("fold:buddy:")) return null;
  if (choice.runtime === "sample" || choice.runtime === "agent" || choice.runtime === "hosted") return null;
  if (choice.runtime === "own") {
    if (choice.connectionId && isOwnKeyProvider(choice.connectionId, undefined, choice.connectionId)) {
      return choice.connectionId;
    }
    return isOwnKeyProvider(choice.provider) ? choice.provider : null;
  }
  const resolved = boxAgent || buddyBoxAgent || botProvider || chatProvider || recentRoute || "";
  return isOwnKeyProvider(resolved, undefined, choice.connectionId) ? resolved : null;
}

/** Shared own-key route detector used by both `Timeline` (window divider) and `LongChatBar` (fullness indicator)
 *  so both always agree on whether the chat runs through a person's own key. */
export function isOwnKeyChatActive(
  botName: string,
  botProvider: string,
  chatProvider: string | undefined,
  boxAgent: string | undefined,
  buddyBoxAgent: string | undefined,
  recentRoute: string | undefined,
  choice: AiChoice,
  kind: RuntimeKind | null,
): boolean {
  return (
    activeOwnKeyProvider(botName, botProvider, chatProvider, boxAgent, buddyBoxAgent, recentRoute, choice, kind) !== null
  );
}

/** Converts timeline items into `OwnKeyWindowLine[]` with the exact same turn-exclusion rules as `Timeline.tsx`. */
export function chatItemsToOwnKeyLines(
  items: readonly ChatItem[],
  ends: ReadonlyMap<string, TurnEnd>,
): OwnKeyWindowLine[] {
  const lines: OwnKeyWindowLine[] = [];
  let turnFailed = false;
  for (const it of items) {
    if (it.kind === "user") {
      if (it.error || it.held || it.wait || it.id.startsWith("seed-")) continue;
      turnFailed = false;
      lines.push({ id: it.id, role: "user", text: it.text });
    } else if (it.kind === "activity") {
      if (it.turn.outcome === "error" || (it.turn.outcome === "interrupted" && !!it.turn.error?.trim())) {
        turnFailed = true;
      } else if (it.turn.outcome === "done") {
        turnFailed = false;
      }
    } else if (it.kind === "assistant" && !it.id.startsWith("clarify-note-") && !it.id.startsWith("seed-")) {
      const end = ends.get(it.id);
      const failed = turnFailed || it.partial === "failed" || end?.kind === "failed";
      lines.push({ id: it.id, role: "assistant", text: it.text, ...(failed ? { excluded: true } : {}) });
    }
  }
  return lines;
}

/** Counts eligible in-memory user/assistant messages for a Connected conversation. */
export function countConnectedMessages(items: readonly ChatItem[]): number {
  let n = 0;
  for (const it of items) {
    if (it.kind === "user") {
      if (it.error || it.held || it.wait || it.id.startsWith("seed-")) continue;
      if (it.text.trim()) n += 1;
    } else if (it.kind === "assistant") {
      if (it.id.startsWith("clarify-note-") || it.id.startsWith("seed-") || it.partial === "failed") continue;
      if (it.text.trim()) n += 1;
    }
  }
  return n;
}

function jsonBytes(text: string): number {
  return utf8.encode(JSON.stringify(text)).length - 2;
}

function buildEligibleOwnKeyLines(rows: readonly OwnKeyWindowLine[]): OwnKeyWindowLine[] {
  const out: OwnKeyWindowLine[] = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i];
    if (row.id.startsWith("seed-") || row.role !== "user") {
      i += 1;
      continue;
    }
    const answers: OwnKeyWindowLine[] = [];
    let j = i + 1;
    while (j < rows.length && rows[j].role === "assistant") {
      if (!rows[j].id.startsWith("seed-")) answers.push(rows[j]);
      j += 1;
    }
    const nonBlankAnswers = answers.filter((a) => a.text.trim().length > 0);
    const turnExcluded =
      Boolean(row.excluded) ||
      !row.text.trim() ||
      answers.some((a) => Boolean(a.excluded) || isOmittedOwnKeyReply(a.text));
    if (!turnExcluded && nonBlankAnswers.length > 0) {
      out.push(row);
      for (const a of nonBlankAnswers) out.push(a);
    }
    i = j;
  }
  return out;
}

/** Computes honest own-key context fullness purely from in-memory history using the exact same turn-eligibility,
 *  `SEND_BYTES`, and `SEND_MAX_MESSAGES` rules as `ownKeyWindowCutoffId`, with zero fake token guesses. */
export function ownKeyContextFullness(lines: readonly OwnKeyWindowLine[], nextText = ""): OwnKeyContextFullness {
  const eligible = buildEligibleOwnKeyLines(lines);
  const cutoffId = ownKeyWindowCutoffId(lines, nextText);
  const nextBytes = jsonBytes(nextText);
  const kept: OwnKeyWindowLine[] = [];
  let size = nextBytes;
  let droppedByBudget = cutoffId !== null;
  for (let i = eligible.length - 1; i >= 0; i -= 1) {
    const l = eligible[i];
    if (!l.text.trim()) continue;
    if (kept.length >= SEND_MAX_MESSAGES) {
      droppedByBudget = true;
      break;
    }
    const bytes = jsonBytes(l.text);
    if (size + bytes > SEND_BYTES) {
      droppedByBudget = true;
      break;
    }
    kept.unshift(l);
    size += bytes;
  }
  while (kept.length && kept[0].role !== "user") kept.shift();
  let usedBytes = 0;
  for (const l of kept) usedBytes += jsonBytes(l.text);
  const usedMessages = kept.length;
  const totalMessages = eligible.length;
  const ratio = droppedByBudget ? 1 : Math.max(usedBytes / SEND_BYTES, usedMessages / SEND_MAX_MESSAGES);
  const pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
  return {
    kind: "own_key",
    pct,
    usedBytes,
    maxBytes: SEND_BYTES,
    usedMessages,
    totalMessages,
    maxMessages: SEND_MAX_MESSAGES,
    trimmed: droppedByBudget,
  };
}

export interface ShortenInput {
  system: string;
  prompt: string;
  count: number;
  /** Number of entries kept in the prompt (fewer than `count` when truncated). */
  includedCount: number;
  /** True when older turns or part of an entry were omitted to fit the summarization budget. */
  truncated: boolean;
}

const cleanText = (raw: string): string => revealHidden(maskSecrets(raw.replace(STRIP_CONTROLS, "")));

function tailByChars(lines: readonly string[], maxChars: number): { body: string; includedCount: number; truncated: boolean } {
  const picked: string[] = [];
  let used = 0;
  let truncated = false;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    const len = [...line].length;
    const sep = picked.length > 0 ? 2 : 0;
    if (used + sep + len > maxChars) {
      truncated = true;
      if (picked.length === 0 && maxChars > 40) {
        const room = Math.max(0, maxChars - 1);
        picked.unshift(`…${[...line].slice(-room).join("")}`);
      }
      break;
    }
    picked.unshift(line);
    used += sep + len;
  }
  return { body: picked.join("\n\n"), includedCount: picked.length, truncated };
}

function tailByBytes(lines: readonly string[], maxBytes: number): { body: string; includedCount: number; truncated: boolean } {
  const picked: string[] = [];
  let used = 0;
  let truncated = false;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    const bytes = utf8.encode(line).length;
    const sep = picked.length > 0 ? 2 : 0;
    if (used + sep + bytes > maxBytes) {
      truncated = true;
      if (picked.length === 0 && maxBytes > 128) {
        const chars = [...line];
        let acc = "";
        let accBytes = 0;
        for (let k = chars.length - 1; k >= 0; k -= 1) {
          const ch = chars[k];
          const chBytes = utf8.encode(ch).length;
          if (accBytes + chBytes > maxBytes - 4) break;
          acc = ch + acc;
          accBytes += chBytes;
        }
        picked.unshift(`…${acc}`);
      }
      break;
    }
    picked.unshift(line);
    used += sep + bytes;
  }
  return { body: picked.join("\n\n"), includedCount: picked.length, truncated };
}

/** Builds a bounded, secret-masked summarization prompt from in-memory chat items.
 *  When `freeTier` is true (free/uncertain-tier Gemini key), strips carried chat context, carried quotes, workspace
 *  memory, and attached files from each entry BEFORE prepending `User:` / `Manut:` labels (matching `ownKey.ts`) and
 *  drops entries that become empty after stripping. Each entry's raw body is masked BEFORE adding speaker labels (so
 *  line-anchored rules match line 1 at column 0), and the joined transcript is masked again BEFORE slicing so
 *  multi-line or cross-turn secrets are never split. */
export function buildShortenInput(
  items: readonly ChatItem[],
  opts: { mode: "own_key" | "connected"; freeTier?: boolean },
): ShortenInput | null {
  const rawEntries: string[] = [];
  for (const it of items) {
    if (it.kind === "user") {
      if (it.error || it.held || it.wait || it.id.startsWith("seed-")) continue;
      const text = (opts.freeTier ? stripMessageForFreeTier(it.text) : it.text).trim();
      if (!text) continue;
      const safe = revealHidden(maskSecrets(text.replace(STRIP_CONTROLS, ""))).trim();
      if (!safe) continue;
      rawEntries.push(`User: ${safe}`);
    } else if (it.kind === "assistant") {
      if (it.id.startsWith("clarify-note-") || it.id.startsWith("seed-") || it.partial === "failed") continue;
      const raw = it.text.trim();
      if (!raw || isOmittedOwnKeyReply(raw)) continue;
      const text = (opts.freeTier ? stripMessageForFreeTier(raw) : raw).trim();
      if (!text) continue;
      const safe = revealHidden(maskSecrets(text.replace(STRIP_CONTROLS, ""))).trim();
      if (!safe) continue;
      rawEntries.push(`Manut: ${safe}`);
    }
  }
  if (rawEntries.length === 0) return null;

  // Join masked entries with a non-control printable ASCII marker guaranteed absent from all entries, then run a final
  // masking pass across the whole transcript so multi-line or cross-turn secrets remain masked without stripping our delimiter.
  let n = 0;
  let sep = "\n<<<TURN_SEP_0>>>\n";
  while (rawEntries.some((entry) => entry.includes(sep))) {
    n += 1;
    sep = `\n<<<TURN_SEP_${n}>>>\n`;
  }
  const maskedEntries = revealHidden(maskSecrets(rawEntries.join(sep)))
    .split(sep)
    .map((s) => s.trim())
    .filter(Boolean);

  const instruction = t("chat.long.shortenPrompt");
  const system = t("chat.long.shortenSystem");

  if (opts.mode === "connected") {
    const instrChars = [...instruction].length + 2;
    const room = Math.max(0, MAX_CHAT_TEXT - instrChars);
    const sliced = tailByChars(maskedEntries, room);
    if (!sliced.body) return null;
    const prompt = `${instruction}\n\n${sliced.body}`;
    return { system, prompt, count: maskedEntries.length, includedCount: sliced.includedCount, truncated: sliced.truncated };
  }

  const sliced = tailByBytes(maskedEntries, OWN_KEY_SHORTEN_MAX_BYTES);
  if (!sliced.body) return null;
  return { system, prompt: `${instruction}\n\n${sliced.body}`, count: maskedEntries.length, includedCount: sliced.includedCount, truncated: sliced.truncated };
}

const tight = (text: string): string =>
  text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim())
    .join("\n");

/** Formats an AI-written summary into a carried context block (`carry.ts` `splitSent`-compatible)
 *  with secrets masked and length bounded to `CONTEXT_MAX`. When `truncated` is true, notes honestly that older
 *  messages were left out to fit the summarization budget. */
export function buildSummaryContext(sourceTitle: string, summary: string, truncated = false): string {
  const title = firstWords(cleanText(sourceTitle), SUMMARY_TITLE_MAX) || t("thread.untitled");
  const head = [t("carry.ctx.head", { title }), t("carry.ctx.fence"), t("carry.ctx.title", { v: title })];
  const end = t("carry.ctx.end", { title });
  const label = t("chat.long.summaryPrefix");
  const truncLine = truncated ? t("chat.long.summaryTruncatedNote") : "";
  const fixed = [...head, ...(truncLine ? [truncLine] : []), end].reduce((n, l) => n + l.length + 1, 0) + label.length + 2;
  const room = Math.max(200, CONTEXT_MAX - fixed);
  const body = cutTo(tight(cleanText(summary)), room);
  return [...head, ...(truncLine ? [truncLine] : []), `${label}\n${body}`, end].join("\n");
}
