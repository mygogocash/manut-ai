// What GitHub's `gh` does: which of its subcommands read, which open a pull request or issue, and which send.
// Its own file because it is one program's reading.
import { printsEnv } from "./jq";
import { samePath, URL_LIKE } from "./paths";
import { readOptions, readValues } from "./reads";
import { has, isOpt, live, say, sends, textAfter, thisMac, unknownProgram, v, type Verdict } from "./verdict";
import { writeOptions, writeValues } from "./writes";
import { type Where } from "./types";

/** A link gh would follow to a host other than GitHub's own, or a repository named with its host (`-R host/owner/repo`):
 *  gh then talks to that host, and the words it sends there can carry anything out. */
const ghElsewhere = (words: string[]) =>
  words.some((w, i) => {
    if (URL_LIKE.test(w) && !/^https?:\/\/(www\.)?github\.com(\/|$)/i.test(w)) return true;
    const repo = isOpt(w, "--repo") && w.includes("=") ? w.slice(w.indexOf("=") + 1) : w === "-R" || w === "--repo" ? (words[i + 1] ?? "") : /^-R./.test(w) ? w.slice(2) : null;
    return repo !== null && (URL_LIKE.test(repo) || repo.split("/").length > 2);
  });

/** The gh commands whose `-w` is not `--web` and is a read's own option (gh 2.103.3's `gh help reference`, item 234b): `gh
 *  run list`'s is `--workflow`, which picks the runs listed. The two others whose `-w` is not `--web`, `gh browse`'s
 *  (`--wiki`) and `gh repo deploy-key add`'s (`--allow-write`), are no reads either way, so they keep reading it as
 *  `--web`, which asks. */
const W_IS_NOT_WEB = new Set(["run list"]);

export function gh(words: string[], where: Where): Verdict {
  const [, area, act] = words;
  const head = 3;
  // `gh api` is a web client: what it asks GitHub, or the host `--hostname` names, is up to the words
  if (area === "api" || has(words, "--hostname") || ghElsewhere(words)) return sends();
  // `--web` opens the person's browser on the page; `-w` is its short form on every command but those above
  if (has(words, "--web", ...(W_IS_NOT_WEB.has(`${area} ${act}`) ? [] : ["-w"]))) return unknownProgram("gh");
  // `--template` is a Go template for a listing's output and a template's name for `gh issue create`, so its value is
  // text; `gh pr create`'s is a file to start the body from, checked as any path is (item 287b, the second review of
  // #1221: `gh pr create --template /Users/fon/x.md` went alone at Everything in the project, its path read as text,
  // rather than stopping at the folder outside the project as its `-T` did)
  const text = textAfter(words, ["-t", "--title", "-b", "--body", "-m", "--message", "--subject", "-q", "--jq", ...(area === "pr" && act === "create" ? [] : ["--template"])]);
  const reads = ["list", "view", "status", "checks", "diff"];
  /** A read, by its own list of options (item 234, `reads.ts`): any other asks. gh's `--jq` is gojq given gh's environment
   *  (go-gh's `pkg/jq`, `WithEnvironLoader`), so a filter with `$ENV` or `env` prints every key gh was started with, as
   *  printenv does. */
  const look = (r: Verdict): Verdict => {
    const key = area === "status" ? "gh status" : `gh ${area} ${act}`;
    const args = words.slice(area === "status" ? 2 : 3);
    if (readValues(key, args, "-q --jq").some(printsEnv)) return thisMac();
    return readOptions(key, args) ? r : unknownProgram("gh");
  };
  const history = () => look(v("read", say("kit.say.history")));
  switch (area) {
    case "pr":
      if (act === "create") {
        // a request on a repository the words name, or one opened from another folder than the session's, which may be
        // another repository (item 120)
        if (words.some((w) => w === "-R" || /^-R./.test(w) || isOpt(w, "--repo"))) return { ...sends(), saves: true, sends: true };
        if (!samePath(where.cwd || where.root, where.root)) return { ...live(), saves: true, sends: true };
        // only the options on its list (item 287b, `writes.ts`): `--attach` uploads the file it names, and `--recover` reads one
        if (!writeOptions("gh pr create", words.slice(head))) return { ...unknownProgram("gh"), saves: true, sends: true };
        // a body read from a file, or from a template file, which no read of the folder sees (item 120), found as gh reads its
        // words (item 287b): bundled after a flag too (`-dF .env`, `-dF.env`), and never in another option's value
        const fromFile = writeValues("gh pr create", words.slice(head), "-F --body-file -T --template").length > 0;
        return v("push", say("kit.say.pr"), head, { saves: true, sends: true, text, ...(fromFile ? { fromFile: true as const } : {}) });
      }
      if (act === "merge") return live();
      // it checks out the request's branch (item 120), with only the options on its list (item 287b): `--force` resets the
      // local branch to the request's, and `--worktree` checks it out elsewhere
      if (act === "checkout") return writeOptions("gh pr checkout", words.slice(head)) ? v("change", say("kit.say.change"), head, { moves: true }) : unknownProgram("gh");
      return reads.includes(act ?? "") ? history() : sends();
    case "repo":
      // what follows `--` goes to git's clone as its own options (`--upload-pack` runs a program), so with it the clone asks
      if (act === "clone") return writeOptions("gh repo clone", words.slice(head)) && !words.includes("--") ? v("change", say("kit.say.change"), head, { moves: true }) : unknownProgram("gh");
      return ["view", "list"].includes(act ?? "") ? history() : sends();
    case "release":
      return ["list", "view"].includes(act ?? "") ? history() : live();
    case "workflow":
      return ["list", "view"].includes(act ?? "") ? history() : live();
    case "run":
    case "issue":
      return reads.includes(act ?? "") ? look(v("read", say("kit.say.history"), undefined, { text })) : sends();
    case "search":
      // the five searches gh 2.103.3 has; any other word is not one
      return ["code", "commits", "issues", "prs", "repos"].includes(act ?? "") ? look(v("read", say("kit.say.history"), undefined, { text })) : unknownProgram("gh");
    case "status":
      return history();
    default:
      return unknownProgram("gh");
  }
}
