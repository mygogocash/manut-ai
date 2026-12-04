// An approval card's title in one plain sentence (item 309): the business action, built only from what the ask already
// names, for a person who has never seen a shell. "Run this command?" with `ls` becomes "Run a command on this Mac?", and
// "Allow Write to change notes.txt?" becomes "Change the file notes.txt?".
//
// This changes what the card says at the top, never what is asked or how it settles: the answer sent is the same one,
// through the same call (respond.ts). The exact action is never lost: a card whose sentence was built here keeps the
// agent's own words, the whole command, the folder and the tool under Details, one tap away and never cut
// (Cards.slot.tsx), and Details opens by itself when the command carries a warning, a key or a hidden character.
//
// Only an ask from a coding agent is reworded: the shell names its step (`tool`) or writes one of its fixed sentences.
// Every other ask keeps its own title as it is: a request of the person's business (a reply, an email, a post) already
// says what it does in words, and an ask whose words are not read here whole is better shown as it came than guessed at.
import { t, type Key } from "../../i18n";
import type { ApprovalItem } from "../../state/store";

export interface PlainAsk {
  /** The card's one sentence. */
  title: string;
  /** The sentence was built here, so the agent's own words and the exact action go under Details. */
  reworded: boolean;
}

/** The shell's fixed words (src/code/ask.ts reads the same ones for Kit's dial). */
const RUN = /^Run (?:this |a |shell )?command\b/i;
const CHANGE = /^Allow (.+?) to change (.+)\?$/s;
const TOOL = /^Allow ([A-Za-z][\w.-]*)\?$/;
const READS = /^(?:Read|NotebookRead|View|Grep|Glob|LS)$/;

/** The paths a step names, kept as written: a path in the sentence is never shortened, so it is the one approved. */
export const stepPaths = (item: ApprovalItem): string[] => (Array.isArray(item.tool?.paths) ? item.tool.paths.filter((p) => typeof p === "string" && p.trim() !== "") : []);

/** "Change the file a.txt?" for one path, "Change 3 files?" for more (each listed under Details), and the kind's own
 *  sentence with no path. */
function files(paths: string[], one: Key, many: Key, none: Key): string {
  if (paths.length === 1) return t(one, { file: paths[0]! });
  if (paths.length > 1) return t(many, { n: String(paths.length) });
  return t(none);
}

/** The card's sentence: built from the step the shell named or its own fixed words, else the ask's own title as it came. */
export function plainAsk(item: ApprovalItem): PlainAsk {
  const kept = { title: item.title, reworded: false };
  // a plan, a computer use card and a browser write's sentence have words of their own already (Cards.slot.tsx)
  if (item.plan || item.whole || item.shop || item.tool?.computer) return kept;
  const said = (title: string): PlainAsk => ({ title, reworded: true });
  const tool = item.tool;
  if (tool && typeof tool === "object") {
    const paths = stepPaths(item);
    switch (tool.kind) {
      case "command":
        return said(t("card.plain.run"));
      case "edit":
      case "write":
        return said(files(paths, "card.plain.change", "card.plain.changeN", "card.plain.changeAny"));
      case "delete":
        return said(files(paths, "card.plain.delete", "card.plain.deleteN", "card.plain.deleteAny"));
      case "read":
        return said(files(paths, "card.plain.read", "card.plain.readN", "card.plain.readAny"));
      case "fetch":
        return said(t("card.plain.fetch"));
      // any other tool is reworded only from the shell's own "Allow <tool>?" below: a title in words of its own (a
      // connector's "Add a row to Books?") already says more than the tool's name would
    }
  }
  const title = item.title.trim();
  if (RUN.test(title) && item.command.trim()) return said(t("card.plain.run"));
  const change = CHANGE.exec(title);
  // one file, whole as the shell wrote it; a list, one cut short ("…") or the shell's "files" for none it could name says
  // only that files change, and the shell's own words with every name it gave stay under Details
  if (change) return said(/,|…|\.\.\.$/.test(change[2]!) || change[2] === "files" ? t("card.plain.changeAny") : t("card.plain.change", { file: change[2]! }));
  const named = TOOL.exec(title);
  if (named) return said(READS.test(named[1]!) ? t("card.plain.readAny") : t("card.plain.tool", { tool: named[1]! }));
  return kept;
}
