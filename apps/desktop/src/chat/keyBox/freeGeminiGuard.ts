// Free-tier Gemini privacy guards (item 396):
// 1. Leave customer-sourced workspace memory and files out of the system prompt when using a free Gemini key.
// 2. Detect phone numbers, email addresses, ID numbers and bank account numbers before sending so Manut stops to ask.
export type PersonalInfoKind = "phone" | "email" | "id_number" | "bank_account";

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
// Bank account numbers: 10-12 digits (123-4-56789-0, 123-456-7890, or plain 10-12 digits), checked after phone/ID matches.
const BANK_FORMATTED_RE = /(?:^|[^\d])(?:\d{3}-\d-\d{5}-\d|[1-9]\d{2}-\d{3}-\d{4})(?:$|[^\d])/;
const BANK_PLAIN_RE = /(?:^|[^\d])([1-9]\d{9,11})(?:$|[^\d])/;

/** Returns which personal-info categories appear in `text`, in stable display order. */
export function detectPersonalInfo(text: string): PersonalInfoKind[] {
  if (!text.trim()) return [];
  const found: PersonalInfoKind[] = [];
  if (EMAIL_RE.test(text)) found.push("email");

  // Check 13-digit ID numbers before shorter phone/bank patterns so a 13-digit ID is classified accurately.
  const withoutIds = text.replace(
    /(?:^|[^\d])(?:\d[-\s]?\d{4}[-\s]?\d{5}[-\s]?\d{2}[-\s]?\d|\d{3}-\d{2}-\d{4})(?=$|[^\d])/g,
    (m) => {
      if (!found.includes("id_number")) found.push("id_number");
      return " ".repeat(m.length);
    },
  );

  // Check Thai/international phones before plain 10-digit bank accounts so a 10-digit mobile starting with 0 is a phone.
  const withoutPhones = withoutIds.replace(
    /(?:^|[^\d])(?:\+\d{1,3}[-\s]?\d{1,4}[-\s]?\d{3,4}[-\s]?\d{3,4}|0[689]\d[-\s]?\d{3}[-\s]?\d{4}|0[2-7][-\s]?\d{3}[-\s]?\d{4})(?=$|[^\d])/g,
    (m) => {
      if (!found.includes("phone")) found.push("phone");
      return " ".repeat(m.length);
    },
  );

  if (BANK_FORMATTED_RE.test(withoutPhones) || BANK_PLAIN_RE.test(withoutPhones)) {
    found.push("bank_account");
  }
  return found;
}

const MEMORY_BLOCK_RE =
  /<(?:workspace_memory|shop_memory|customer_memory|attached_files?|workspace_files?)\b[^>]*>[\s\S]*?<\/(?:workspace_memory|shop_memory|customer_memory|attached_files?|workspace_files?)>/gi;

const MEMORY_SECTION_RE =
  /\n##\s*(?:workspace memory|shop memory|customer memory|memory|workspace files?|attached files?)\b[\s\S]*?(?=\n##\s|$)/gi;

// Matches buddyPrompt's actual memory block ("What the team knows about the owner's work:\n- ...") and fenced facts/files.
const BUDDY_MEMORY_BLOCK_RE =
  /(?:^|\n)What the team knows about the owner's work:\n(?:(?:- [^\n]*|Nothing yet\.)(?:\n|$))*/g;

const FENCED_FACTS_RE = /(?:^|\n)<<<facts\n[\s\S]*?\nfacts>>>(?:\n|$)/g;
const FENCED_FILE_RE =
  /(?:^|\n)(?:\[Manut AI: the owner attached the file below\.[^\n]*\]\n)?<<<file[^\n]*\n[\s\S]*?\nfile>>>(?:\n|$)/g;
const ATTACHED_LINE_RE = /(?:^|\n)\[Manut AI: the owner attached [^\n]*\](?:\n|$)/g;

/** Removes customer-sourced workspace memory and file blocks from `prompt` when answering through a free Gemini key. */
export function stripWorkspaceMemoryForFreeTier(prompt: string): string {
  return prompt
    .replace(MEMORY_BLOCK_RE, "")
    .replace(MEMORY_SECTION_RE, "")
    .replace(BUDDY_MEMORY_BLOCK_RE, "\n")
    .replace(FENCED_FACTS_RE, "\n")
    .replace(FENCED_FILE_RE, "\n")
    .replace(ATTACHED_LINE_RE, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
