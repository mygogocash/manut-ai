// A bot's agent draft: a fenced ```manut-agent block in its reply holding one JSON object
// `{"name": "...", "program": "...", "args": ["acp"], "install": "..."}` (unknown keys ignored). The block is
// not shown in the bubble (stripDrafts); each one gets an "Add agent" chip under the reply (AgentChip.tsx) that opens
// Settings › Agents' own confirm card, filled from the draft and checked again by the shell. Nothing is written until
// that card's Add. Drafts are read only from bot replies in a bot's main chat and in Hermes folder chats, never from
// tool output, Slack/Discord mirrors (elsewhere lines) or a CLI agent's session chat.
import { botRefusal, mockCheck, type CustomWhy } from "../../sessions/custom";

/** One draft as the bot wrote it: the fields the confirm card takes, nothing else. */
interface AgentDraft {
  name: string;
  program: string;
  args: string[];
  install: string;
}

/** A draft block found in a reply: the draft, or why it cannot be one (`ag.why.<code>`; `json`: not one JSON object). */
export type DraftBlock = { draft: AgentDraft; why: null } | { draft: AgentDraft | null; why: CustomWhy };

const OPEN_LINE = /^ {0,3}(`{3,}|~{3,})[ \t]*manut-agent[ \t]*\r?$/;
const CLOSE_LINE = /^ {0,3}(`{3,}|~{3,})[ \t]*\r?$/;

/** Finds every closed `manut-agent` fenced block in O(n) without cross-line regex backtracking on unclosed openers. */
function findDraftBlocks(text: string): { start: number; end: number; body: string }[] {
  const lines: { start: number; end: number; line: string; hasNl: boolean }[] = [];
  let pos = 0;
  while (pos <= text.length) {
    const nl = text.indexOf("\n", pos);
    if (nl < 0) {
      lines.push({ start: pos, end: text.length, line: text.slice(pos), hasNl: false });
      break;
    }
    lines.push({ start: pos, end: nl, line: text.slice(pos, nl), hasNl: true });
    pos = nl + 1;
  }
  const closers = new Map<string, number[]>();
  for (let i = 0; i < lines.length; i += 1) {
    const m = CLOSE_LINE.exec(lines[i].line);
    if (m) {
      let arr = closers.get(m[1]);
      if (!arr) {
        arr = [];
        closers.set(m[1], arr);
      }
      arr.push(i);
    }
  }
  const cursor = new Map<string, number>();
  const blocks: { start: number; end: number; body: string }[] = [];
  for (let i = 0; i < lines.length; ) {
    const m = OPEN_LINE.exec(lines[i].line);
    if (!m || !lines[i].hasNl) {
      i += 1;
      continue;
    }
    const fence = m[1];
    const arr = closers.get(fence);
    if (!arr) {
      i += 1;
      continue;
    }
    let c = cursor.get(fence) ?? 0;
    while (c < arr.length && arr[c] < i + 2) c += 1;
    cursor.set(fence, c);
    if (c >= arr.length) {
      i += 1;
      continue;
    }
    const j = arr[c];
    const bodyStart = lines[i].end + 1;
    const prev = lines[j - 1];
    const bodyEnd = prev.line.endsWith("\r") ? prev.end - 1 : prev.end;
    const blockEnd = lines[j].line.endsWith("\r") ? lines[j].end - 1 : lines[j].end;
    blocks.push({ start: lines[i].start, end: blockEnd, body: text.slice(bodyStart, bodyEnd) });
    i = j + 1;
  }
  return blocks;
}

/** Each ```manut-agent block of `text`, in order, checked as the shell will check it again. */
export function parseDrafts(text: string): DraftBlock[] {
  if (!text.includes("manut-agent")) return [];
  return findDraftBlocks(text).map((b) => parseOne(b.body));
}

function parseOne(body: string): DraftBlock {
  let v: unknown;
  try {
    v = JSON.parse(body);
  } catch {
    return { draft: null, why: "json" };
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return { draft: null, why: "json" };
  const o = v as Record<string, unknown>;
  const install = o.install ?? "";
  const args = o.args ?? [];
  if (typeof o.name !== "string" || typeof o.program !== "string" || typeof install !== "string" || !Array.isArray(args) || !args.every((a) => typeof a === "string"))
    return { draft: null, why: "shape" };
  const draft: AgentDraft = { name: o.name.trim(), program: o.program.trim(), args: args as string[], install: install.trim() };
  // stricter than the form first (a shell or interpreter, OpenCode, Kilo Code, a built-in's program), then the form's
  // own checks (whether an absolute path is a program here is the shell's to say)
  const why = botRefusal(draft.program) ?? mockCheck({ id: "draft", label: draft.name, program: draft.program, args: draft.args, install: draft.install }, () => true);
  return why ? { draft, why } : { draft, why: null };
}

/** `text` without its manut-agent blocks: the Add agent chip under the reply stands for each one, and its card shows
 *  the exact command. `streaming` also drops a block whose closing fence has not arrived yet. */
export function stripDrafts(text: string, streaming = false): string {
  if (!text.includes("manut-agent")) return text;
  const blocks = findDraftBlocks(text);
  let out = "";
  let last = 0;
  for (const b of blocks) {
    out += text.slice(last, b.start);
    last = b.end;
  }
  out = last === 0 ? text : out + text.slice(last);
  if (streaming) {
    let offset = 0;
    for (const line of out.split("\n")) {
      if (OPEN_LINE.test(line)) {
        out = out.slice(0, offset);
        break;
      }
      offset += line.length + 1;
    }
  }
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

/** Chats whose bot replies may carry drafts: a bot's main chat (its profile name) and a Hermes folder chat (`fold:`);
 *  never a CLI agent's session chat (`agent:`). */
export const draftsAllowed = (chatKey: string): boolean => chatKey.startsWith("fold:") || !chatKey.includes(":");

/** The bot a chat belongs to (its main chat, or the bot a folder chat runs on), for the card's "Proposed by" line. */
export const draftBot = (chatKey: string): string => (chatKey.startsWith("fold:") ? chatKey.slice(5).split(":")[0] : chatKey);
