// "Start in thread": the thread's title and its first message, made from an issue or pull request. The text is what
// the person would paste: the item's address, title and description (cut to 4 KB), then "Work on this issue." Any
// token-like string in the title or description is masked (src/lib/secrets.ts) before it is sent.
import { maskSecrets } from "../lib/secrets";
import type { TaskDetail, TaskItem } from "./types";

export type IssueMessageDetail = { item: Pick<TaskItem, "number" | "title" | "url">; body: TaskDetail["body"] };

/** The most bytes of the description carried into the first message. */
export const BODY_BYTES = 4096;

/** `s` cut to at most `n` UTF-8 bytes, on a character boundary, with "…" when it was cut. */
export function cutBytes(s: string, n: number): string {
  const enc = new TextEncoder();
  if (enc.encode(s).length <= n) return s;
  let out = "";
  let used = 0;
  for (const ch of s) {
    const b = enc.encode(ch).length;
    if (used + b > n - 3) break;
    out += ch;
    used += b;
  }
  // end on a word when one ends in the last fifth
  const sp = out.search(/\s\S*$/);
  if (sp > out.length * 0.8) out = out.slice(0, sp);
  return `${out.trimEnd()}…`;
}

/** `#<n> <title>`, one line. */
export const threadTitle = (item: Pick<TaskItem, "number" | "title">) => `#${item.number} ${maskSecrets(item.title).replace(/\s+/g, " ").trim()}`;

/** The first message of the thread. */
export function firstMessage(d: IssueMessageDetail, ask = "Work on this issue."): string {
  const parts = [maskSecrets(d.item.url), threadTitle(d.item)];
  const body = maskSecrets(d.body).replace(/\r\n?/g, "\n").trim();
  if (body) parts.push(cutBytes(body, BODY_BYTES));
  parts.push(ask);
  return parts.filter(Boolean).join("\n\n");
}

/** Keeping the default on the original formatter preserves its empty-body and byte-limit behavior. */
export const DEFAULT_ISSUE_TEMPLATE = "{link}\n\n#{number} {title}\n\n{body}\n\nWork on this issue.";
export const TEMPLATE_MAX = 16_384;
const templateKey = (agent: string) => `manut.tasks.template.${agent}`;

export function issueTemplate(agent: string): string {
  try {
    const text = localStorage.getItem(templateKey(agent));
    return text ? maskSecrets(text).slice(0, TEMPLATE_MAX) : DEFAULT_ISSUE_TEMPLATE;
  } catch {
    return DEFAULT_ISSUE_TEMPLATE;
  }
}

/** Templates are personal text, stored only on this Mac, with token-like text masked before storage. */
export function saveIssueTemplate(agent: string, text: string): void {
  const value = maskSecrets(text).slice(0, TEMPLATE_MAX);
  if (!value.trim() || value === DEFAULT_ISSUE_TEMPLATE) localStorage.removeItem(templateKey(agent));
  else localStorage.setItem(templateKey(agent), value);
}

export function issueMessage(d: IssueMessageDetail, template = DEFAULT_ISSUE_TEMPLATE): string {
  if (template === DEFAULT_ISSUE_TEMPLATE) return firstMessage(d);
  const slots = {
    title: maskSecrets(d.item.title).replace(/\s+/g, " ").trim(),
    number: String(d.item.number),
    link: maskSecrets(d.item.url),
    body: cutBytes(maskSecrets(d.body).replace(/\r\n?/g, "\n").trim(), BODY_BYTES),
  };
  // A single substitution leaves slot-looking text from an issue as text, never as another template.
  return maskSecrets(maskSecrets(template).slice(0, TEMPLATE_MAX).replace(/\{(title|number|link|body)\}/g, (_, key: keyof typeof slots) => slots[key]));
}
