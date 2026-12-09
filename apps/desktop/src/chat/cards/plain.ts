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
import { t } from "../../i18n";
import type { ApprovalItem } from "../../state/store";
import type { PlainSays, PlainWords } from "./plainSays";

export type { PlainSays, PlainWords } from "./plainSays";

/** The sentence in the person's language. */
export function sayPlain(s: PlainSays): string {
  if ("file" in s) return t(`card.plain.${s.says}`, { file: s.file });
  if ("n" in s) return t(`card.plain.${s.says}`, { n: String(s.n) });
  if ("tool" in s) return t("card.plain.tool", { tool: s.tool });
  return t(`card.plain.${s.says}`);
}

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
const RUN = /^Run (?:this |a |shell )?command\??$/i;
const CHANGE = /^Allow (.+?) to change (.+)\?$/s;
const TOOL = /^Allow ([A-Za-z][\w.-]*)\?$/;
const READS = /^(?:Read|NotebookRead|View|Grep|Glob|LS)$/;
const FILE_KINDS = new Set(["edit", "write", "delete", "read"]);
/** The shell's list of files is more than one name, or one it cut short, or its "files" for none it could name. */
const notOne = (list: string) => /,|…|\.\.\.$/.test(list) || list === "files";

/** The paths a step names, kept as written: a path in the sentence is never shortened, so it is the one approved. */
const stepPaths = (item: ApprovalItem): string[] => (Array.isArray(item.tool?.paths) ? item.tool.paths.filter((p) => typeof p === "string" && p.trim() !== "") : []);

/** "Change the file a.txt?" for one path, "Change 3 files?" for more (each listed above the buttons), and the kind's own
 *  sentence with no path. */
function sentence(paths: string[], kind: "change" | "delete" | "read"): PlainSays {
  if (paths.length === 1) return { says: kind, file: paths[0]! };
  if (paths.length > 1) return { says: `${kind}N`, n: paths.length };
  return { says: `${kind}Any` };
}

/** The card's sentence: built from the step the shell named or its own fixed words, else the ask's own title as it came. */
export function plainAsk(item: ApprovalItem): PlainAsk {
  const words = plainWords(item);
  return words ? { title: sayPlain(words.says), reworded: true, files: words.files } : { title: item.title, reworded: false, files: [] };
}

/** The sentence a paired phone is sent for an ask (item 309c, remote/project.ts `plain`), built only from what the phone is
 *  already sent: the ask's title and the kind of step, never the step's own paths, which the relay has never carried. So a
 *  step that names its files only in `tool.paths` says "Change files on this Mac?" on the phone, where the Mac's card says
 *  "Change the file a.txt?", and every name the phone shows comes from the title it already had. Null when the card keeps the
 *  ask's own title, so the phone draws that title as it always has. */
export function phonePlain(item: ApprovalItem): PlainWords | null {
  const { paths: _paths, ...tool } = item.tool ?? {};
  const words = plainWords(item.tool ? { ...item, tool: tool as NonNullable<ApprovalItem["tool"]> } : item);
  // On the Mac a descriptive title ("Delete old.ts") a command step carries stays under Details. The phone has no Details: its sentence
  // would replace the title and the file the agent named would vanish from the card, the row and the sheet, so the title stays under
  // the sentence as a name, unless it is only the shell's generic "Run this command?" (CodeRabbit on #858).
  const title = item.title.trim();
  if (words && item.tool?.kind === "command" && words.says.says === "run" && words.files.length === 0 && title && !RUN.test(title) && !TOOL.test(title)) return { ...words, files: [title] };
  return words;
}

export function plainWords(item: ApprovalItem): PlainWords | null {
  // a plan, a computer use card and a browser write's sentence have words of their own already (Cards.slot.tsx)
  if (item.plan || item.whole || item.shop || item.tool?.computer) return null;
  const title = item.title.trim();
  const change = CHANGE.exec(title);
  // the names the shell put in its words when it named them nowhere else: shown above the buttons as it wrote them
  // (one whole name too: with no path in the step, the sentence below cannot hold it, so it must not go missing)
  let listed = change && change[2] !== "files" ? [change[2]!] : [];
  const said = (says: PlainSays, files: string[] = []): PlainWords => ({ says, files });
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
        return said({ says: "run" }, item.command.trim() || tool.line || tool.shownLine || !title || RUN.test(title) || TOOL.test(title) ? [] : [title]);
      case "edit":
      case "write":
        return said(sentence(paths, "change"), above);
      case "delete":
        return said(sentence(paths, "delete"), above);
      case "read":
        return said(sentence(paths, "read"), above);
      case "fetch":
        // With no command block under the sentence the title is the only copy of the address, so it stays above the buttons
        // as the shell wrote it (CodeRabbit, #466); a command block already shows it.
        return said({ says: "fetch" }, item.command.trim() || !title || RUN.test(title) || TOOL.test(title) ? [] : [title]);
      // any other tool is reworded only from the shell's own "Allow <tool>?" below: a title in words of its own (a
      // connector's "Add a row to Books?") already says more than the tool's name would
    }
  }
  if (RUN.test(title) && item.command.trim()) return said({ says: "run" });
  // one file, whole as the shell wrote it, is in the sentence; a list or one cut short is shown above the buttons as the
  // shell wrote it, and the sentence says only that files change
  if (change) return notOne(change[2]!) ? said({ says: "changeAny" }, listed) : said({ says: "change", file: change[2]! });
  const named = TOOL.exec(title);
  if (named) return said(READS.test(named[1]!) ? { says: "readAny" } : { says: "tool", tool: named[1]! });
  return null;
}
