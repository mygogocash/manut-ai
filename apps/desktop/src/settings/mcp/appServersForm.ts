// The form that adds or changes one of Manut AI's own MCP servers (AppServers.tsx): what it holds, what is sent from it, and the words of what the
// shell refuses. Pure, so a test draws each case. The checks themselves are the shell's (src-tauri/src/mcp_servers.rs), which decides; the form
// sends what was typed and tells the person the shell's answer, in their language, with the part of the form it is about.
import { DICT, t, type Key } from "../../i18n";
import { agentLabel } from "../../sessions/agents";
import type { AppDraft, AppServer, Refusal, ServerKind } from "./appServersShell";

/** One secret row: an environment variable (a program) or a header (an address), by name and value. */
export interface SecretRow {
  name: string;
  value: string;
}

export interface FormState {
  /** Adding a server, or changing one. */
  adding: boolean;
  /** For a change, what the server was when the form opened (`AppServer.digest`), sent back with the save; empty for an addition. */
  digest: string;
  name: string;
  kind: ServerKind;
  program: string;
  /** The arguments, one per line. */
  args: string;
  address: string;
  /** An address that signs in with one bearer token (the first row's value) and not with headers. */
  bearer: boolean;
  secrets: SecretRow[];
  /** What the saved server had when the form opened: the names of the secrets that have a kept value, and whether it signed in with a bearer
   *  token. A value left empty keeps the kept one only where the shell would, so the form says "kept" only there. */
  kept: { names: readonly string[]; bearer: boolean };
}

export const emptyForm = (): FormState => ({ adding: true, digest: "", name: "", kind: "program", program: "", args: "", address: "", bearer: false, secrets: [], kept: { names: [], bearer: false } });

/** The form for changing `s`: everything it holds but the values of its secrets, which the page never has. A server held back because it was
 *  changed outside the app or saved by an earlier version has no value the shell will keep (its seal is not this entry's), so none shows as kept
 *  and the person types each again. One held back for where its program is (`agent_folder`) keeps its values. */
export function formFrom(s: AppServer): FormState {
  const sealed = s.withheld !== "changed" && s.withheld !== "earlier";
  return {
    adding: false,
    digest: s.digest,
    name: s.name,
    kind: s.kind,
    program: s.program,
    args: s.args.join("\n"),
    address: s.address,
    bearer: s.bearer,
    // a bearer token is one value with no name of its own to show
    secrets: s.bearer ? [{ name: "", value: "" }] : s.secrets.map((x) => ({ name: x.name, value: "" })),
    kept: { names: sealed ? s.secrets.filter((x) => x.kept).map((x) => x.name) : [], bearer: s.bearer },
  };
}

/** Whether `row` has a value kept that an empty value would keep: the shell's rule, which keeps a value only for a secret the saved server had,
 *  signing in the same way. */
export function isKept(f: FormState, row: SecretRow): boolean {
  if (f.adding || f.bearer !== f.kept.bearer) return false;
  return f.kept.names.includes(f.bearer ? "bearer" : row.name.trim());
}

/** The lines of a text, for arguments. The blank lines at the end are not arguments (a person who pressed Enter once too often meant none), and
 *  a text of nothing but blanks is no lines. A blank line between two is one the shell refuses by its number, so the person sees which. */
export function lines(text: string): string[] {
  const all = text.replace(/\r\n?/g, "\n").split("\n");
  while (all.length > 0 && all[all.length - 1]!.trim() === "") all.pop();
  return all;
}

/** What is sent for the form. Names and the program and address are trimmed (a space in one is never meant); a secret's value is sent as typed,
 *  since the shell refuses a space at its end and says so, and a value is never changed on its way. Every secret row is sent, an empty one too,
 *  so a number in a refusal is the number of the row the person sees, and the shell says what is wrong with an empty row. */
export function toDraft(f: FormState): AppDraft {
  const program = f.kind === "program";
  const bearer = !program && f.bearer;
  return {
    adding: f.adding,
    digest: f.adding ? "" : f.digest,
    name: f.name.trim(),
    kind: f.kind,
    program: program ? f.program.trim() : "",
    args: program ? lines(f.args) : [],
    address: program ? "" : f.address.trim(),
    bearer,
    secrets: bearer ? [{ name: "bearer", value: f.secrets[0]?.value ?? "" }] : f.secrets.map((r) => ({ name: r.name.trim(), value: r.value })),
  };
}

/** The form after the person says what the server is. What was typed for the other kind stays, and the secret rows start over, since an
 *  environment variable and a header are not the same thing. */
export function withKind(f: FormState, kind: ServerKind): FormState {
  return f.kind === kind ? f : { ...f, kind, bearer: false, secrets: [] };
}

/** The form after the person says how an address signs in: one bearer token (one row, with no name of its own) or headers (none yet). */
export function withBearer(f: FormState, bearer: boolean): FormState {
  return f.bearer === bearer ? f : { ...f, bearer, secrets: bearer ? [{ name: "", value: "" }] : [] };
}

/** The most secret rows a server has: the shell's own limit, so the form stops offering a row the shell would refuse. */
export const MAX_ROWS = 16;

export const addRow = (f: FormState): FormState => (f.secrets.length >= MAX_ROWS ? f : { ...f, secrets: [...f.secrets, { name: "", value: "" }] });

export const dropRow = (f: FormState, i: number): FormState => ({ ...f, secrets: f.secrets.filter((_, at) => at !== i) });

export const setRow = (f: FormState, i: number, patch: Partial<SecretRow>): FormState => ({ ...f, secrets: f.secrets.map((r, at) => (at === i ? { ...r, ...patch } : r)) });

/** Every refusal the shell can give (`mcp_servers.rs`), as a field and a code. `appServersForm.test.ts` holds this list to the shell's source and
 *  to the four dictionaries, so a code added on either side without words fails there. */
export const REFUSAL_CODES = [
  ["name", "empty"],
  ["name", "chars"],
  ["name", "long"],
  ["name", "listed"],
  ["name", "reserved"],
  ["name", "agent"],
  ["kind", "fixed"],
  ["program", "empty"],
  ["program", "bad"],
  ["program", "relative"],
  ["program", "not_found"],
  ["program", "reference"],
  ["args", "too_many"],
  ["args", "bad"],
  ["args", "reference"],
  ["address", "empty"],
  ["address", "bad"],
  ["address", "scheme"],
  ["address", "plain_http"],
  ["secrets", "too_many"],
  ["secrets", "bearer_program"],
  ["secrets", "bearer_count"],
  ["secrets", "env_name"],
  ["secrets", "header_name"],
  ["secrets", "duplicate"],
  ["secrets", "header_reserved"],
  ["secrets", "value_missing"],
  ["secrets", "value_bad"],
  ["secrets", "value_reference"],
  ["secrets", "value_again"],
  ["secrets", "bearer_value"],
  ["form", "unavailable"],
  ["form", "file_unreadable"],
  ["form", "too_many"],
  ["form", "too_big"],
  ["form", "not_listed"],
  ["form", "list_changed"],
  ["form", "keychain"],
  ["form", "file"],
  ["form", "failed"],
  ["form", "bad_request"],
] as const;

/** The codes whose words name an agent (`{agent}`) or a line or row (`{n}`), which the shell sends as `with`. */
export const NAMES_AGENT: ReadonlySet<string> = new Set(["name.agent"]);
export const NAMES_ROW: ReadonlySet<string> = new Set([
  "args.bad",
  "args.reference",
  "secrets.env_name",
  "secrets.header_name",
  "secrets.duplicate",
  "secrets.header_reserved",
  "secrets.value_missing",
  "secrets.value_bad",
  "secrets.value_reference",
  "secrets.value_again",
]);

const known = (k: string): k is Key => k in DICT.en;

/** What a refusal says, in the person's language. A code this page has no words for, or one that should name an agent or a row and does not,
 *  says the plain did-not-work: never a guess, and never a word of what was typed (a refusal carries none). */
export function refusalWords(r: Refusal): string {
  const code = `${r.field}.${r.why}`;
  const key = `mcp.app.why.${code}`;
  if (!known(key) || ((NAMES_AGENT.has(code) || NAMES_ROW.has(code)) && !r.with)) return t("mcp.app.why.form.failed");
  return t(key, { agent: NAMES_AGENT.has(code) ? agentLabel(r.with ?? "", null) : "", n: NAMES_ROW.has(code) ? (r.with ?? "") : "" });
}

/** Whether changing the form from `prev` to `next` answers a refusal: it was about a part of the form, and that part is what changed. The refusal
 *  then goes, so a field the person has put right does not stay marked. A refusal of the form as a whole (the keychain did not answer) goes only
 *  with the next try. */
export function answers(r: Refusal, prev: FormState, next: FormState): boolean {
  const kind = prev.kind !== next.kind;
  switch (r.field) {
    case "name":
      return prev.name !== next.name;
    case "kind":
      return kind;
    case "program":
      return kind || prev.program !== next.program;
    case "args":
      return kind || prev.args !== next.args;
    case "address":
      return kind || prev.address !== next.address;
    case "secrets":
      return kind || prev.bearer !== next.bearer || prev.secrets !== next.secrets;
    default:
      return false;
  }
}

/** Which secret row a refusal is about (0-based), when it names one, else null. */
export function refusalRow(r: Refusal): number | null {
  if (r.field !== "secrets" || !r.with) return null;
  const n = Number(r.with);
  return Number.isInteger(n) && n >= 1 ? n - 1 : null;
}
