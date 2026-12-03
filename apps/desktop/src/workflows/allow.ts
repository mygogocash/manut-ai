// Which workflows the person allowed to run (item 91). A workflow file is written by whoever can write in `~/.manut/workflows`:
// the person, another program of theirs, or an agent. So a file runs only once the person has looked at every one of its steps
// on Settings › Workflows and pressed "Allow this workflow to run" for it, and only while it is still exactly what they looked
// at. What is kept for each file is the digest of its exact text then (file.ts `digest`) and its project's real path then.
//
// Item 235: the record is the shell's own file, `~/.manut/workflow-allow.json` (src-tauri/src/workflows.rs), never in the
// workflows folder, so nothing that writes a workflow file can write its allowance too. Only the shell writes it, and only what
// it checked itself: Allow sends the shell the file's name, the digest of the text the card drew and the project as the file
// names it, and the shell reads the file again, hashes it and checks the project before it keeps anything (host.ts `allow`).
// The page kept the record in its web storage before (`manut.workflows.allowed`), which any script in the page writes as easily
// as the page does. An allowance found there is not trusted: it is dropped, each workflow waits until the person allows it
// again, and the person is told once why (`dropWebAllowances`). A record that cannot be read, or an entry that is not
// exactly an allowance, allows nothing: the file is "not allowed yet".
import type { Workflow } from "./file";

/** What the person allowed for one file. */
interface Allowance {
  /** SHA-256 of the file's exact text the person looked at, lowercase hex. */
  digest: string;
  /** The project folder's real path when they allowed it. */
  project: string;
  /** When, in ms. */
  at: number;
}

/** Allowances by file name. */
export type Allowances = Record<string, Allowance>;

/** Where a workflow stands: allowed and unchanged since, never allowed (a new file, a renamed one, one that took over another's
 *  name), or changed since the person allowed it. */
export type Standing = "allowed" | "not_allowed" | "changed";

/** Where the page kept allowances before item 235: read only to drop it. */
const WEB_KEY = "manut.workflows.allowed";
/** Set when allowances were dropped from web storage, until the person has read why each workflow waits to be allowed again.
 *  It allows nothing, so a script in the page that writes it only shows the notice. */
const ASK_AGAIN_KEY = "manut.workflows.askAgain";

/** A file name the shell lists (src-tauri/src/workflows.rs `plain_name`). */
const plainFile = (f: string) => f.length <= 100 && /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(f);
const isDigest = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);

/** The allowances in `v` (the shell's answer); anything that is not exactly an allowance is left out, so it allows nothing. */
export function allowancesOf(v: unknown): Allowances {
  const out: Allowances = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [file, a] of Object.entries(v as Record<string, unknown>)) {
    if (!plainFile(file) || !a || typeof a !== "object") continue;
    const o = a as Record<string, unknown>;
    if (!isDigest(o.digest) || typeof o.project !== "string" || !o.project || typeof o.at !== "number" || !Number.isFinite(o.at)) continue;
    out[file] = { digest: o.digest, project: o.project, at: o.at };
  }
  return out;
}

/** `allowancesOf` for a record as text. Exported for item 178's property test, which feeds it every kind of damaged allowance;
 *  item 179 had found no reader before that test. */
export function parseAllowances(text: string | null): Allowances {
  try {
    return allowancesOf(text ? JSON.parse(text) : {});
  } catch {
    return {};
  }
}

/** Where `wf` stands against `allowed`. */
export function standingOf(wf: Pick<Workflow, "file" | "digest">, allowed: Allowances): Standing {
  const a = Object.hasOwn(allowed, wf.file) ? allowed[wf.file] : undefined;
  if (!a) return "not_allowed";
  return a.digest === wf.digest ? "allowed" : "changed";
}

/** Item 235: drops the allowances kept in the page's web storage, by an app from before this item or by any script in the page,
 *  without reading one as allowing anything. When at least one was exactly an allowance, the person is to be told once that
 *  the workflows they allowed must be allowed again (`askAgain`), so nothing they allowed is lost without a word. The notice
 *  names no workflow: what web storage held could have been written by anything in the page, and the app does not vouch for it.
 *  The notice is kept before the record goes (CodeRabbit on #280): a record dropped first, by an app that then stopped or a
 *  notice that could not be written, would leave nothing for the next start to tell the person from. True when it was told
 *  to tell them. */
export function dropWebAllowances(): boolean {
  try {
    const old = localStorage.getItem(WEB_KEY);
    if (old === null) return false;
    const tell = Object.keys(parseAllowances(old)).length > 0;
    if (tell) localStorage.setItem(ASK_AGAIN_KEY, "1");
    localStorage.removeItem(WEB_KEY);
    return tell;
  } catch {
    // no storage, or a notice it would not keep: the record stays for the next start, and allows nothing meanwhile
    return false;
  }
}

/** Whether the person is still to be told why the workflows they allowed wait to be allowed again. */
export function askAgain(): boolean {
  try {
    return localStorage.getItem(ASK_AGAIN_KEY) === "1";
  } catch {
    return false;
  }
}

/** The person read it: it is not said again. */
export function clearAskAgain(): void {
  try {
    localStorage.removeItem(ASK_AGAIN_KEY);
  } catch {
    /* no storage: the notice goes for this run of the app */
  }
}
