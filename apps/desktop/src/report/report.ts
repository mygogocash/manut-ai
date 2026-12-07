// The plain-text report behind Settings › Report a problem (item 105), the pure half. It says what a person's own coding
// agent, or a maintainer, needs to start: the app's version and edition, the macOS version and chip, each coding agent's
// version and whether it is signed in (yes or no, never an account), git's version, the last problems and the switches
// that change behaviour.
//
// What it never holds, whatever it is given: an account id, an email, a shop name, chat text, a prompt or a file's
// contents. Two things make that so. The builder reads only the named fields below, so a field a caller adds is not
// copied. And every line it writes is cleaned: `maskSecrets` (the app's one masker) first, then email addresses, the
// person's home folder as `~` (and any other `/Users/<name>` or `/home/<name>`), and any long quoted stretch, which is
// where a message that quotes a prompt would put it.
import { trimEndChars } from "../lib/linearText";
import { maskSecrets } from "../lib/secrets";
import type { MeasuresLaunch, MeasuresPage, MeasuresSnapshot } from "../measures/shell";

export interface ReportAgent {
  /** The agent's own name (Claude Code), never the name the person gave it. */
  label: string;
  installed: boolean;
  version: string;
  /** null: this app cannot tell (only Claude Code and Codex have a sign-in it can read). */
  signedIn: boolean | null;
}

export interface ReportInput {
  app: string;
  edition: "github" | "app-store";
  macos: string;
  chip: string;
  agents: ReportAgent[];
  git: { installed: boolean; version: string };
  errors: { at: number; source: string; text: string }[];
  switches: { label: string; on: boolean }[];
  /** The person's home folder, replaced by `~` wherever it appears. */
  home: string;
  /** Item 212's counters, kept on this computer only (src/measures/): numbers, never a name. Absent: not part of this report, which
   *  is what the report a paired phone is sent is (it is not looked at on this Mac first). null: asked for, and none are kept. */
  measures?: MeasuresSnapshot | null;
}

/** How many problems the report shows. */
export const MAX_ERRORS = 20;
/** A quoted stretch longer than this is dropped: it is text someone wrote, not a cause. */
const QUOTE_MAX = 24;

const isHomeBoundary = (ch: string): boolean => ch === "/" || ch === '"' || ch === "'" || ch === ")" || ch === "," || ch === ":" || ch === ";" || /\s/.test(ch);

/** Replaces every occurrence of `home` followed by end-of-string or a delimiter with `~` without dynamic RegExp compilation. */
function replaceHomePath(s: string, home: string): string {
  if (home.length <= 1 || !s.includes(home)) return s;
  let out = "";
  let pos = 0;
  let lastEmit = 0;
  const hLen = home.length;
  while (pos < s.length) {
    const at = s.indexOf(home, pos);
    if (at < 0) break;
    const end = at + hLen;
    if (end === s.length || isHomeBoundary(s.charAt(end))) {
      out += `${s.slice(lastEmit, at)}~`;
      lastEmit = end;
      pos = end;
    } else {
      pos = at + 1;
    }
  }
  return lastEmit === 0 ? s : out + s.slice(lastEmit);
}

const isEmailLocal = (c: number): boolean =>
  (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 46 || c === 95 || c === 37 || c === 43 || c === 45;
const isEmailHost = (c: number): boolean => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 45;

/** Linear-time email redaction equivalent to `/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g` without O(n^2) backtracking. */
function redactEmails(s: string): string {
  if (!s.includes("@")) return s;
  let out = "";
  let lastEmit = 0;
  let search = 0;
  const n = s.length;
  while (search < n) {
    const at = s.indexOf("@", search);
    if (at < 0) break;
    let start = at;
    while (start > lastEmit && isEmailLocal(s.charCodeAt(start - 1))) start -= 1;
    if (start === at) {
      search = at + 1;
      continue;
    }
    let p = at + 1;
    const firstStart = p;
    while (p < n && isEmailHost(s.charCodeAt(p))) p += 1;
    if (p === firstStart) {
      search = at + 1;
      continue;
    }
    let dots = 0;
    let validEnd = -1;
    while (p < n && s.charCodeAt(p) === 46) {
      const nextSeg = p + 1;
      let q = nextSeg;
      while (q < n && isEmailHost(s.charCodeAt(q))) q += 1;
      if (q === nextSeg) break;
      dots += 1;
      validEnd = q;
      p = q;
    }
    if (dots === 0) {
      search = at + 1;
      continue;
    }
    out += `${s.slice(lastEmit, start)}[email]`;
    lastEmit = validEnd;
    search = validEnd;
  }
  return lastEmit === 0 ? s : out + s.slice(lastEmit);
}

/** `text` made safe to put in a report: one pass of the app's masker, then the rest. */
export function clean(text: string, home: string): string {
  let s = maskSecrets(text);
  const h = trimEndChars(home, "/");
  s = replaceHomePath(s, h);
  s = s.replace(/\/(?:Users|home)\/[^/\s"'),:;]+/g, "~");
  s = redactEmails(s);
  s = s.replace(/"([^"\n]*)"/g, (all, inner: string) => (inner.length > QUOTE_MAX ? '"[text]"' : all));
  return s.replace(/\s+/g, " ").trim();
}

/** `2026-11-26 10:15 UTC`: the same in every time zone, so a report reads the same wherever it is opened. */
export function stamp(at: number): string {
  return `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

const word = (v: string, home: string): string => clean(v, home).slice(0, 40) || "unknown";

const times = (n: number): string => `${n} ${n === 1 ? "time" : "times"}`;
const ms = (n: number): string => `${Math.round(n)} ms`;
const part = (label: string, value: number | null, from = 0): string => `${label} ${value === null ? "not seen" : ms(from + value)}`;

/** How a launch's pages loaded again and how often its content process ended, for the lines below. */
const again = (l: MeasuresLaunch): number => Math.max(l.loads - 1, 0);

/** A page's start-up marks as one line: from the process's start for the launch's first page (`from` is when its load began), and
 *  from the load's own start for a page that loaded again, which is how long that reload took to a usable chat. */
function startOf(p: MeasuresPage, first: boolean): string {
  const from = first ? p.beganMs : 0;
  const chats = p.chatsMs.length ? p.chatsMs.map((c) => ms(from + c)).join(", ") : "none continued";
  return `${part("first paint", p.firstPaintMs, from)}, ${part("session list", p.listMs, from)}, continuing chats' first events ${chats}`;
}

/** Item 212's counters as report lines, all numbers and fixed words (src/measures/, docs/session-core-rust.md). They are the
 *  person's own, kept on this computer only; they are in the report they read before it goes anywhere, and in no other: none
 *  given (`undefined`) is no lines at all, and none kept (`null`) is a line that says so. */
export function measuresLines(m: MeasuresSnapshot | null | undefined): string[] {
  if (m === undefined) return [];
  if (m === null) return ["Measures: not kept in this build"];
  const out = [`Measures (kept on this computer only, counted since ${stamp(m.since)}):`];
  const now = m.launches[m.launches.length - 1];
  if (!now) return out;
  out.push(`- This launch (started ${stamp(now.at)}): main's page loaded again ${times(again(now))}, main's content process ended ${times(now.ends)}`);
  const first = now.pages[0];
  if (first && now.loads <= now.pages.length) out.push(`- This launch's start, from the process's start: ${startOf(first, true)}`);
  const last = now.pages[now.pages.length - 1];
  if (last && now.pages.length > 1) out.push(`- The latest load, a reload (it began ${ms(last.beganMs)} after the process started), from its own start: ${startOf(last, false)}`);
  const n = m.launches.length;
  const sum = (pick: (l: MeasuresLaunch) => number) => m.launches.reduce((total, l) => total + pick(l), 0);
  out.push(`- All ${n} launch${n === 1 ? "" : "es"} counted: main's page loaded again ${times(sum(again))}, main's content process ended ${times(sum((l) => l.ends))}`);
  const a = m.asks;
  out.push(
    a.answered === 0
      ? "- Asks you answered that Kit's dial was never given: none yet"
      : `- Asks you answered that Kit's dial was never given: ${a.answered}; its rules would have allowed ${a.allowed} and refused ${a.refused} by themselves`,
  );
  return out;
}

/** The report, as plain text. */
export function buildReport(i: ReportInput): string {
  const home = i.home;
  const out: string[] = [];
  out.push("Manut AI problem report");
  out.push("");
  out.push(`App: Manut AI ${word(i.app, home)} (${i.edition === "app-store" ? "Mac App Store" : "GitHub"})`);
  out.push(`macOS: ${word(i.macos, home)}`);
  out.push(`Chip: ${word(i.chip, home)}`);
  out.push(`git: ${i.git.installed ? word(i.git.version, home) : "not installed"}`);
  out.push("");
  out.push("Coding agents:");
  for (const a of i.agents) {
    const state = !a.installed ? "not installed" : `${word(a.version, home)}, ${a.signedIn === null ? "sign-in not checked" : a.signedIn ? "signed in" : "not signed in"}`;
    out.push(`- ${clean(a.label, home).slice(0, 40)}: ${state}`);
  }
  if (i.agents.length === 0) out.push("- none found");
  out.push("");
  out.push("Switches:");
  for (const s of i.switches) out.push(`- ${clean(s.label, home).slice(0, 60)}: ${s.on ? "on" : "off"}`);
  out.push("");
  const counters = measuresLines(i.measures);
  if (counters.length) {
    for (const line of counters) out.push(clean(line, home));
    out.push("");
  }
  const errors = i.errors.slice(0, MAX_ERRORS);
  out.push(errors.length ? `Last problems (newest first, ${errors.length}):` : "Last problems: none since this run started");
  for (const e of errors) out.push(`- ${stamp(e.at)} ${clean(e.source, home).slice(0, 12)}: ${clean(e.text, home).slice(0, 200)}`);
  out.push("");
  out.push("Nothing else is included: no accounts, emails, chats, prompts or file contents.");
  return out.join("\n");
}

/** The title and body of a new issue: the first line of the report names the app, the body is the whole report. */
export function issueOf(report: string, app: string): { title: string; body: string } {
  return { title: `Problem report: Manut AI ${app}`, body: report };
}

/** The address of the repository's new-issue page with the title and body filled in. `repo` is `owner/name`, read from the
 *  updater's own address (`repoOf`), never typed here. GitHub reads long text in the address, but a very long one is refused, so
 *  the body is cut to `BODY_MAX` characters with a line saying so. */
const BODY_MAX = 6000;
export function issueUrl(repo: string, issue: { title: string; body: string }): string {
  const body = issue.body.length > BODY_MAX ? `${issue.body.slice(0, BODY_MAX)}\n\n[cut: the rest of the report was copied, not sent]` : issue.body;
  return `https://github.com/${repo}/issues/new?title=${encodeURIComponent(issue.title)}&body=${encodeURIComponent(body)}`;
}

/** `owner/name` from a GitHub address such as the updater's (`https://github.com/owner/name/releases/...`), else null. */
export function repoOf(url: string): string | null {
  const m = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:\/|$)/.exec(url);
  return m ? `${m[1]}/${m[2]}` : null;
}
