// An approval card's title in one plain sentence (item 309): the business action, built only from what the ask already
// names, for a person who has never seen a shell. "Run this command?" with `ls` becomes "Run a command on this Mac?", and
// "Allow Write to change notes.txt?" becomes "Change the file notes.txt?".
//
// This changes what the card says at the top, never what is asked or how it settles: the answer sent is the same one,
// through the same call (respond.ts). The exact action stays on the card, above the buttons and never folded (the lead's
// ruling on #466, CLAUDE.md "Approvals settle once"): the whole command right under the sentence, and every file name
// when the sentence names none or only counts them (`files`). Only the agent's own words and the folder go under Details
// (Cards.slot.tsx).
//
// Only an ask from a coding agent is reworded: the shell names its step (`tool`) or writes one of its fixed sentences.
// Every other ask keeps its own title as it is: a request of the person's business (a reply, an email, a post) already
// says what it does in words, and an ask whose words are not read here whole is better shown as it came than guessed at.
import { t, type Key } from "../../i18n";
import type { ApprovalItem } from "../../state/store";

export interface PlainAsk {
  /** The card's one sentence. */
  title: string;
  /** The sentence was built here, so the agent's own words go under Details. */
  reworded: boolean;
  /** The file names the card shows above its buttons, each whole as the ask gave it: every path of a step that names more
   *  than one, or the shell's own list when it named them only in its words. Empty when the sentence names the one file
   *  or the ask names none. */
  files: string[];
}

/** The shell's fixed words (src/code/ask.ts reads the same ones for Kit's dial). */
const RUN = /^Run (?:this |a |shell )?command\b/i;
const CHANGE = /^Allow (.+?) to change (.+)\?$/s;
const TOOL = /^Allow ([A-Za-z][\w.-]*)\?$/;
const READS = /^(?:Read|NotebookRead|View|Grep|Glob|LS)$/;
const FILE_KINDS = new Set(["edit", "write", "delete", "read"]);
/** The shell's list of files is more than one name, or one it cut short, or its "files" for none it could name. */
const notOne = (list: string) => /,|…|\.\.\.$/.test(list) || list === "files";

/** The paths a step names, kept as written: a path in the sentence is never shortened, so it is the one approved. */
export const stepPaths = (item: ApprovalItem): string[] => (Array.isArray(item.tool?.paths) ? item.tool.paths.filter((p) => typeof p === "string" && p.trim() !== "") : []);

/** "Change the file a.txt?" for one path, "Change 3 files?" for more (each listed above the buttons), and the kind's own
 *  sentence with no path. */
function sentence(paths: string[], one: Key, many: Key, none: Key): string {
  if (paths.length === 1) return t(one, { file: paths[0]! });
  if (paths.length > 1) return t(many, { n: String(paths.length) });
  return t(none);
}

/** The card's sentence: built from the step the shell named or its own fixed words, else the ask's own title as it came. */
export function plainAsk(item: ApprovalItem): PlainAsk {
  const kept: PlainAsk = { title: item.title, reworded: false, files: [] };
  // a plan, a computer use card and a browser write's sentence have words of their own already (Cards.slot.tsx)
  if (item.plan || item.whole || item.shop || item.tool?.computer) return kept;
  const title = item.title.trim();
  const change = CHANGE.exec(title);
  // the names the shell put in its words when it named them nowhere else: shown above the buttons as it wrote them
  // (one whole name too: with no path in the step, the sentence below cannot hold it, so it must not go missing)
  let listed = change && change[2] !== "files" ? [change[2]!] : [];
  const said = (words: string, files: string[] = []): PlainAsk => ({ title: words, reworded: true, files });
  const tool = item.tool;
  if (tool && typeof tool === "object") {
    const paths = stepPaths(item);
    // A file step with no path whose title is the agent's own words ("Delete `old.ts`") would lose both the action and
    // the file to a generic sentence, so those words stay above the buttons as written.
    if (paths.length === 0 && listed.length === 0 && FILE_KINDS.has(tool.kind) && title && !RUN.test(title) && !TOOL.test(title)) listed = [title];
    // The agent's own action words ("Delete `old.ts`") stay above the buttons whenever the generic sentence replaces them,
    // paths or not: the sentence says "Change", and what is approved is a deletion (CodeRabbit, #466). The shell's own fixed
    // words say nothing the sentence does not, so they are not repeated.
    const ownWords = paths.length > 0 && FILE_KINDS.has(tool.kind) && title && !RUN.test(title) && !TOOL.test(title) && !change ? [title] : [];
    const above = paths.length > 1 ? [...ownWords, ...paths] : paths.length === 0 ? listed : ownWords;
    switch (tool.kind) {
      case "command":
        // With no command text anywhere (not `command`, not the step's own line) the title is the only copy of the action, so it
        // stays above the buttons as the shell wrote it (CodeRabbit, #466); a command block already shows the text otherwise.
        return said(t("card.plain.run"), item.command.trim() || tool.line || tool.shownLine || !title || RUN.test(title) || TOOL.test(title) ? [] : [title]);
      case "edit":
      case "write":
        return said(sentence(paths, "card.plain.change", "card.plain.changeN", "card.plain.changeAny"), above);
      case "delete":
        return said(sentence(paths, "card.plain.delete", "card.plain.deleteN", "card.plain.deleteAny"), above);
      case "read":
        return said(sentence(paths, "card.plain.read", "card.plain.readN", "card.plain.readAny"), above);
      case "fetch":
        // With no command block under the sentence the title is the only copy of the address, so it stays above the buttons
        // as the shell wrote it (CodeRabbit, #466); a command block already shows it.
        return said(t("card.plain.fetch"), item.command.trim() || !title || RUN.test(title) || TOOL.test(title) ? [] : [title]);
      // any other tool is reworded only from the shell's own "Allow <tool>?" below: a title in words of its own (a
      // connector's "Add a row to Books?") already says more than the tool's name would
    }
  }
  if (RUN.test(title) && item.command.trim()) return said(t("card.plain.run"));
  // one file, whole as the shell wrote it, is in the sentence; a list or one cut short is shown above the buttons as the
  // shell wrote it, and the sentence says only that files change
  if (change) return notOne(change[2]!) ? said(t("card.plain.changeAny"), listed) : said(t("card.plain.change", { file: change[2]! }));
  const named = TOOL.exec(title);
  if (named) return said(READS.test(named[1]!) ? t("card.plain.readAny") : t("card.plain.tool", { tool: named[1]! }));
  return kept;
}
