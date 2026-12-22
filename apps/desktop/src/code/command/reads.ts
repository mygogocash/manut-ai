// The everyday reads' options (item 234): for cat, ls and the reads of git, gh, docker, podman, kubectl, terraform, OpenTofu and helm, the
// options each takes harmlessly, and `readOptions`, which asks whether a line's options are all of them.
// Its own file because, as `options.ts`'s lists for the checks, they are long and are changed by reading a program's own
// documentation, not by changing code.
import { optionNames, optionsOf, valuesOf, type Known } from "./options";

// ---- the everyday reads' options (item 234) -----------------------------------------------------------------------
//
// Until item 234 these reads went alone with any option but the few each program's reading looked for, and item 220's
// audit found options nobody had looked for that run a program the person's settings name (`git log --ext-diff`), print
// the environment (gh's `--jq '$ENV'`), read a file outside the folder behind a second `=` (kubectl's
// `-o go-template-file=…`), or reach another computer (`helm template --enable-dns`). So, as item 116 did for the checks,
// each read is now read from a list of the options its program takes harmlessly: any other option asks. Each list was
// read from the program's own documentation as installed on the Mac that built it: `man cat` and `man ls` (macOS's own,
// BSD), git 2.54 (Apple) and its manual pages, gh 2.103.3, docker 29.9.3 with Compose 5.7.1, kubectl 1.36.1 and
// terraform 1.15.5, each subcommand's `--help`; helm, which is not installed there, from its flag definitions in its
// source (main at 54a8b35, and the release-3.22 branch at d6c1a0e). `docs/decisions/234-ask-holes.md` says which options were left out and
// why. podman and OpenTofu, not installed there either, were read the same way in item 234b (`234b-ask-holes-2.md`). A
// read here with no list (`podman compose`) takes no option at all.
//
// The lists are `literal`: a `--no-` form counts only where it is written, since several are options of their own
// (`git diff --no-index`) and pflag, which gh, docker, kubectl and helm parse with, takes none it was not given. A short
// letter is written as a value only when the program reads what follows it as one: a flag written as a value would hide
// the letters after it in a bundle (`-nX`), so when in doubt a letter is a flag, which only ever asks more.

/** git's `-<n>`, a count of commits (`git log -5`), of lines of context (`git grep -3`) or a compression level (`git archive -9`). */
const GIT_DIGITS = "-0 -1 -2 -3 -4 -5 -6 -7 -8 -9";

/** The diff options git's diff, log, show and stash show share (git-diff(1)). Left out: `--ext-diff` and `--textconv`, which
 *  run the program the person's settings name for a file (`diff.external`, a driver's `textconv`), and `--output`, which
 *  the git reading takes out before it reads the rest with these, and reads as a change (`outputOf` in `git.ts`). */
const GIT_DIFF_FLAGS = [
  "-p -u --patch -s --no-patch --raw --patch-with-raw --indent-heuristic --no-indent-heuristic --minimal --patience --histogram",
  "--compact-summary --numstat --shortstat --cumulative --summary --patch-with-stat -z --name-only --name-status --no-color",
  "--no-color-moved --no-color-moved-ws --no-renames --rename-empty --no-rename-empty --check --full-index --binary",
  "--find-copies-harder -D --irreversible-delete --pickaxe-all --pickaxe-regex -R --no-relative -a --text --ignore-cr-at-eol",
  "--ignore-space-at-eol -b --ignore-space-change -w --ignore-all-space --ignore-blank-lines -W --function-context --exit-code",
  "--quiet --no-ext-diff --no-textconv --no-prefix --default-prefix --ita-invisible-in-index",
].join(" ");

const GIT_DIFF_VALUES = [
  "-U --unified --output-indicator-new --output-indicator-old --output-indicator-context --anchored --diff-algorithm",
  "--color-moved-ws --word-diff-regex --ws-error-highlight --diff-filter -S -G --find-object -O --skip-to --rotate-to -I",
  "--ignore-matching-lines --inter-hunk-context --src-prefix --dst-prefix --line-prefix --max-depth -l --stat-width",
  "--stat-name-width --stat-count --stat-graph-width",
].join(" ");

const GIT_DIFF_OPTIONAL =
  "--stat --dirstat -X --dirstat-by-file --submodule --color --color-moved --word-diff --color-words --abbrev -B --break-rewrites -M --find-renames -C --find-copies --relative --ignore-submodules";

/** The revision and formatting options of git log, show, whatchanged, reflog show and stash list (git-log(1)). Left out:
 *  `--show-signature`, which runs gpg (the `%G` placeholders of a format are looked for by `verifiesSignature`);
 *  `--alternate-refs`, which runs `core.alternateRefsCommand`; and `--remerge-diff` and `--diff-merges` (whose `remerge`
 *  is the same), which redo each merge, and a merge runs the driver the person's settings name for a file
 *  (`merge.<driver>.driver`). */
const GIT_LOG_FLAGS = [
  "--follow --no-decorate --clear-decorations --source --mailmap --no-mailmap --use-mailmap --no-use-mailmap --full-diff",
  "--log-size --all-match --invert-grep -i --regexp-ignore-case --basic-regexp -E --extended-regexp -F --fixed-strings -P",
  "--perl-regexp --remove-empty --merges --no-merges --no-min-parents --no-max-parents --first-parent",
  "--exclude-first-parent-only --maximal-only --not --all --reflog --single-worktree --ignore-missing --bisect --stdin",
  "--cherry-mark --cherry-pick --left-only --right-only --cherry -g --walk-reflogs --merge --boundary",
  "--simplify-by-decoration --show-pulls --full-history --dense --sparse --simplify-merges --date-order --author-date-order",
  "--topo-order --reverse --do-walk --abbrev-commit --no-abbrev-commit --oneline --no-expand-tabs --no-notes",
  "--show-notes-by-default --standard-notes --no-standard-notes --relative-date --parents --children --left-right --graph",
  "--no-graph-indent --graph-indent -m -c --cc --dd --no-diff-merges --combined-all-paths -t",
  GIT_DIGITS,
].join(" ");

const GIT_LOG_VALUES = [
  "-n --max-count --max-count-oldest --skip --since --after --since-as-filter --until --before --author --committer",
  "--grep-reflog --grep --min-parents --max-parents --glob --exclude --exclude-hidden --format --encoding --date",
  "--decorate-refs --decorate-refs-exclude -L --graph-lane-limit",
].join(" ");

const GIT_LOG_OPTIONAL = "--decorate --branches --tags --remotes --ancestry-path --no-walk --pretty --expand-tabs --notes --show-notes --show-linear-break";

const GIT_LOG: Known = {
  flags: `${GIT_LOG_FLAGS} ${GIT_DIFF_FLAGS}`,
  values: `${GIT_LOG_VALUES} ${GIT_DIFF_VALUES}`,
  optional: `${GIT_LOG_OPTIONAL} ${GIT_DIFF_OPTIONAL}`,
};

/** gh's options for the JSON a read prints: `--jq` is looked at by `printsEnv` as well, since gh's jq sees its environment,
 *  and `--template`'s functions (`gh help formatting`) read nothing but the JSON. */
const GH_JSON = "-q --jq --json -t --template";

/** The repository a read names, on the commands whose help lists it: `ghElsewhere` reads it first, for another host. */
const GH_REPO = "-R --repo";

/** Both, which most of gh's reads take. */
const GH_JSON_REPO = `${GH_JSON} ${GH_REPO}`;

/** kubectl's own options that every read takes (`kubectl options`): which cluster, context, user and namespace of the
 *  person's own settings, how long to wait, and `--profile`, `--profile-output` and `--cache-dir`, which the kubectl
 *  reading takes as a change once the rest of the line is on its list (any profile but `none` writes one, and the cache
 *  is a folder it writes). Left out: `--as` and the rest of another identity, a key, a password or a certificate on the
 *  line, `--insecure-skip-tls-verify`, and `-v` and `--vmodule`, which log the requests and responses. */
const KUBECTL_FLAGS = "--disable-compression --match-server-version --warnings-as-errors";

const KUBECTL_VALUES = "--cluster --context --user -n --namespace --request-timeout --log-flush-frequency --profile --profile-output --cache-dir";

/** helm's own options that every read takes (`pkg/cli/environment.go`): which namespace and context of the person's own
 *  settings, how fast to ask, and color. Left out: a token, another identity or a certificate for the cluster, and the
 *  files of settings, repositories and caches it would read instead of the person's own. */
const HELM_FLAGS = "--debug";

const HELM_VALUES = "-n --namespace --kube-context --burst-limit --qps --color --colour";

/** helm's options that set a chart's values without reading a file: `--set-file` reads one, which a second `=` hides from
 *  every path check (`--set-file=key=/abs`). */
const HELM_SET = "-f --values --set --set-string --set-json --set-literal";

const kubectl = (k: Known): Known => ({ flags: `${KUBECTL_FLAGS} ${k.flags ?? ""}`, values: `${KUBECTL_VALUES} ${k.values ?? ""}` });

const helm = (k: Known): Known => ({ flags: `${HELM_FLAGS} ${k.flags ?? ""}`, values: `${HELM_VALUES} ${k.values ?? ""}`, optional: k.optional });

const READ_OPTIONS: Record<string, Known> = {
  // macOS's cat (BSD): `-l` only locks what it writes to. Its other options number lines or show what cannot be seen.
  cat: { flags: "-b -e -l -n -s -t -u -v" },
  // macOS's ls (BSD): each letter only chooses what is listed and how. `-D` takes a strftime format, and `--color` the
  // only long option it has.
  ls: {
    flags: "-@ -A -B -C -F -G -H -I -L -O -P -R -S -T -U -W -X -a -b -c -d -e -f -g -h -i -k -l -m -n -o -p -q -r -s -t -u -v -w -x -y -1 -% -,",
    values: "-D",
    optional: "--color",
  },
  // GNU's, for a Linux machine (item 234b), from coreutils 9.12's own option tables (`src/cat.c` and `src/ls.c` at
  // c0f8514d): none writes or runs anything. GNU getopt also takes a long option shortened to any unambiguous start,
  // which the list does not, so a shortened one asks.
  "cat (GNU)": {
    flags: "-b -e -n -s -t -u -v -A -E -T --number-nonblank --number --squeeze-blank --show-nonprinting --show-ends --show-tabs --show-all --help --version",
  },
  // `--hyperlink` wraps each name in a `file://` link with the machine's name, which only a terminal reads, and `--color`
  // reads the colors from `LS_COLORS`
  "ls (GNU)": {
    flags: [
      "-a -b -c -d -f -g -h -i -k -l -m -n -o -p -q -r -s -t -u -v -x -A -B -C -D -F -G -H -L -N -Q -R -S -U -X -Z -1",
      "--all --escape --directory --dired --full-time --group-directories-first --human-readable --inode --kibibytes",
      "--numeric-uid-gid --no-group --hide-control-chars --reverse --size --almost-all --ignore-backups --file-type --si",
      "--dereference-command-line --dereference-command-line-symlink-to-dir --dereference --literal --quote-name --recursive",
      "--show-control-chars --zero --context --author --help --version",
    ].join(" "),
    values: "-w --width -I --ignore --hide --indicator-style --quoting-style --format --sort -T --tabsize --time --time-style --block-size",
    optional: "--classify --color --hyperlink",
  },

  "git log": GIT_LOG,
  "git diff": {
    flags: `${GIT_DIFF_FLAGS} --cached --staged --merge-base --no-index --base --ours --theirs ${GIT_DIGITS}`,
    values: GIT_DIFF_VALUES,
    optional: GIT_DIFF_OPTIONAL,
  },
  "git status": {
    flags:
      "-v --verbose --no-verbose -s --short --no-short -b --branch --no-branch --show-stash --no-show-stash --ahead-behind --no-ahead-behind --long --no-long -z --null --no-null --renames --no-renames --no-porcelain --no-untracked-files --no-ignored --no-ignore-submodules --no-column",
    optional: "--porcelain -u --untracked-files --ignored --ignore-submodules --column -M --find-renames",
  },
  // `--contents`, `-S` and `--ignore-revs-file` read a file, which is checked as any path is
  "git blame": {
    flags:
      "--incremental --no-incremental -b --root --no-root --show-stats --progress --no-progress --score-debug -f --show-name -n --show-number -p --porcelain --line-porcelain -c -t -l -s -e --show-email -w --color-lines --color-by-age --reverse --first-parent",
    values: "--diff-algorithm --ignore-rev --ignore-revs-file -S --contents -L --since --date --encoding",
    optional: "-C -M --abbrev",
  },
  "git ls-files": {
    flags:
      "-z -t -v -f -c --cached -d --deleted -m --modified -o --others -i --ignored -s --stage -k --killed --directory --empty-directory --no-empty-directory --eol -u --unmerged --resolve-undo --exclude-standard --full-name --recurse-submodules --error-unmatch --debug --deduplicate --sparse",
    values: "-x --exclude -X --exclude-from --exclude-per-directory --with-tree --format",
    optional: "--abbrev",
  },
  "git ls-tree": { flags: "-d -r -t -z -l --long --name-only --name-status --object-only --full-name --full-tree", values: "--format", optional: "--abbrev" },
  "git describe": { flags: "--contains --debug --all --tags --long --first-parent --exact-match --always", values: "--candidates --match --exclude", optional: "--abbrev --dirty --broken" },
  "git rev-parse": {
    flags:
      "--parseopt --sq-quote --keep-dashdash --stop-at-non-option --stuck-long --revs-only --no-revs --flags --no-flags --verify -q --quiet --sq --not --symbolic --symbolic-full-name --all --local-env-vars --git-dir --git-common-dir --show-toplevel --show-superproject-working-tree --shared-index-path --absolute-git-dir --is-inside-git-dir --is-inside-work-tree --is-bare-repository --is-shallow-repository --show-cdup --show-prefix --show-ref-format",
    values: "--default --prefix --output-object-format --glob --exclude --exclude-hidden --disambiguate --path-format --resolve-git-dir --git-path --since --after --until --before",
    optional: "--short --abbrev-ref --branches --tags --remotes --show-object-format",
  },
  // its own list: its `-n` is `--numbered`, a flag, where log's takes a count. A `--format` of its own is left out, and
  // `--group=format:…` is looked at by `verifiesSignature`.
  "git shortlog": {
    flags:
      "-c --committer --no-committer -n --numbered --no-numbered -s --summary --no-summary -e --email --no-email --all --no-merges --merges --first-parent --reverse",
    values: "--group --since --until --author",
    optional: "-w",
  },
  // `--textconv` and `--filters` run the programs the person's settings name for a file
  "git cat-file": {
    flags: "-e -p -t -s --use-mailmap --no-use-mailmap --mailmap --no-mailmap -Z --batch-all-objects --buffer --no-buffer --follow-symlinks --unordered",
    values: "--path --filter",
    optional: "--batch --batch-check --batch-command",
  },
  "git merge-base": { flags: "-a --all --octopus --independent --is-ancestor --fork-point" },
  "git name-rev": { flags: "--name-only --tags --all --annotate-stdin --stdin --undefined --no-undefined --always", values: "--refs --exclude" },
  "git check-ignore": { flags: "-q --quiet -v --verbose --stdin -z -n --non-matching --no-index --index" },
  "git count-objects": { flags: "-v --verbose -H --human-readable" },
  "git version": { flags: "--build-options" },
  // `-m`, `-w`, `-i` and their long names start a manual page viewer, a browser or info
  "git help": { flags: "-a --all --external-commands --no-external-commands --aliases --no-aliases -v --verbose -g --guides --user-interfaces --developer-interfaces -c" },
  "git var": {},
  // `--textconv` runs a driver's program, and `-O` opens the matches in a program (the git reading asks for it first)
  "git grep": {
    flags: [
      "--cached --no-cached --no-index --index --untracked --no-untracked --exclude-standard --no-exclude-standard --recurse-submodules",
      "--no-recurse-submodules -v --invert-match -i --ignore-case -w --word-regexp -a --text -I --no-textconv -r --recursive --no-recursive",
      "-E --extended-regexp -G --basic-regexp -F --fixed-strings -P --perl-regexp -n --line-number --no-line-number --column -h -H",
      "--full-name -l --files-with-matches --name-only -L --files-without-match -z --null -o --only-matching -c --count --no-color",
      "--break --heading -p --show-function -W --function-context --and --or --not -q --quiet --all-match",
      GIT_DIGITS,
    ].join(" "),
    values: "--max-depth -C --context -B --before-context -A --after-context --threads -f -e -m --max-count",
    optional: "--color",
  },
  // `--add-file` reads a file into the archive it prints, which is checked as any path is; `-o` and `--output` write the
  // archive into the file they name, a change (item 287b)
  "git archive": { flags: `-v --verbose --worktree-attributes -l --list ${GIT_DIGITS}`, values: "--format --prefix --add-file --add-virtual-file --mtime", outputs: "-o --output" },
  "git reflog list": {},
  "git reflog exists": {},
  "git stash show": {
    flags: `-u --include-untracked --no-include-untracked --only-untracked ${GIT_DIFF_FLAGS}`,
    values: GIT_DIFF_VALUES,
    optional: GIT_DIFF_OPTIONAL,
  },
  "git worktree list": { flags: "--porcelain -v --verbose -z", values: "--expire" },
  "git submodule": { flags: "-q --quiet --cached --recursive" },
  "git remote": { flags: "-v --verbose" },
  "git remote show": { flags: "-v --verbose -n" },
  "git remote get-url": { flags: "-v --verbose --push --all" },
  // a dry run: `-i` asks what to remove, and `-f` is left to the reading that knows what removes
  "git clean": { flags: "-n --dry-run -d -x -X -q --quiet", values: "-e --exclude" },

  "gh pr list": { flags: "-d --draft --help", values: `--app -a --assignee -A --author -B --base -H --head -l --label -L --limit -S --search -s --state ${GH_JSON_REPO}` },
  "gh pr view": { flags: "-c --comments --help", values: GH_JSON_REPO },
  "gh pr status": { flags: "-c --conflict-status --help", values: GH_JSON_REPO },
  "gh pr checks": { flags: "--fail-fast --required --watch --help", values: `-i --interval ${GH_JSON_REPO}` },
  // `--allow-escape-sequences` passes what someone else wrote in a diff to whatever shows it, as commands to a terminal
  "gh pr diff": { flags: "--name-only --patch --help", values: `--color -e --exclude ${GH_REPO}` },
  "gh repo view": { flags: "--help", values: `-b --branch ${GH_JSON}` },
  "gh repo list": { flags: "--archived --fork --no-archived --source --help", values: `-l --language -L --limit --topic --visibility ${GH_JSON}` },
  "gh release list": { flags: "--exclude-drafts --exclude-pre-releases --help", values: `-L --limit -O --order ${GH_JSON_REPO}` },
  "gh release view": { flags: "--help", values: GH_JSON_REPO },
  "gh workflow list": { flags: "-a --all --help", values: `-L --limit ${GH_JSON_REPO}` },
  "gh workflow view": { flags: "-y --yaml --help", values: `-r --ref ${GH_REPO}` },
  "gh run list": { flags: "-a --all --help", values: `-b --branch -c --commit --created -e --event -L --limit -s --status -u --user -w --workflow ${GH_JSON_REPO}` },
  "gh run view": { flags: "--exit-status --log --log-failed -v --verbose --help", values: `-a --attempt -j --job ${GH_JSON_REPO}` },
  "gh issue list": { flags: "--help", values: `--app -a --assignee -A --author -l --label -L --limit --mention -m --milestone -S --search -s --state --type ${GH_JSON_REPO}` },
  "gh issue view": { flags: "-c --comments --help", values: GH_JSON_REPO },
  "gh issue status": { flags: "--help", values: GH_JSON_REPO },
  "gh search code": { flags: "--help", values: `--extension --filename --language -L --limit --match --owner --size ${GH_JSON_REPO}` },
  "gh search commits": {
    flags: "--merge --help",
    values: `--author --author-date --author-email --author-name --committer --committer-date --committer-email --committer-name --hash -L --limit --order --owner --parent --sort --tree --visibility ${GH_JSON_REPO}`,
  },
  "gh search issues": {
    flags: "--archived --include-prs --locked --no-assignee --no-label --no-milestone --no-project --help",
    values: `--app --assignee --author --closed --commenter --comments --created --interactions --involves --label --language -L --limit --match --mentions --milestone --order --owner --project --reactions --search-type --sort --state --team-mentions --updated --visibility ${GH_JSON_REPO}`,
  },
  "gh search prs": {
    flags: "--archived --draft --locked --merged --no-assignee --no-label --no-milestone --no-project --help",
    values: `--app --assignee --author -B --base --checks --closed --commenter --comments --created -H --head --interactions --involves --label --language -L --limit --match --mentions --merged-at --milestone --order --owner --project --reactions --review --review-requested --reviewed-by --sort --state --team-mentions --updated --visibility ${GH_JSON_REPO}`,
  },
  "gh search repos": {
    flags: "--archived --help",
    values: `--created --followers --forks --good-first-issues --help-wanted-issues --include-forks --language --license -L --limit --match --number-topics --order --owner --size --sort --stars --topic --updated --visibility ${GH_JSON}`,
  },
  "gh status": { flags: "--help", values: "-e --exclude -o --org" },

  // docker's `--format` is a Go template over what the command prints, with docker's own functions and none that reads a
  // file or the environment
  "docker ps": { flags: "-a --all -l --latest --no-trunc -q --quiet -s --size", values: "-f --filter --format -n --last" },
  "docker images": { flags: "-a --all --digests --no-trunc -q --quiet --tree", values: "-f --filter --format" },
  // `--details` adds what the container was told to attach to each line, its environment variables among them
  "docker logs": { flags: "-f --follow -t --timestamps", values: "--since -n --tail --until" },
  "docker version": { values: "-f --format" },
  "docker info": { values: "-f --format" },
  "docker compose ps": { flags: "-a --all --dry-run --no-trunc --orphans -q --quiet --services", values: "--filter --format --status" },
  "docker compose logs": { flags: "--dry-run -f --follow --no-color --no-log-prefix -t --timestamps", values: "--index --since -n --tail --until" },
  // only listings: `--environment` and `--variables` print the values filled in from the person's environment, and
  // `--resolve-image-digests`, `--lock-image-digests` and `--hash` ask a registry or print more than a name
  "docker compose config": { flags: "--services --volumes --profiles --images --networks -q --quiet --dry-run", values: "--format" },
  "docker compose ls": { flags: "-a --all --dry-run -q --quiet", values: "--filter --format" },
  // podman 6.2.1's own (item 234b), from its flag definitions in its source (`cmd/podman` at 3471162e), since podman is not
  // installed on the Mac that built them. Its `--format` is a Go template with podman's functions (join, json, lower, pad,
  // split, title, truncate and upper: `pkg/report`), none of which reads a file or the environment, over listings that hold
  // no environment. `-n` is a different option in each. Left out: `ps --sync`, which writes what it finds into podman's own
  // records, and `logs --details`, as docker's. `podman compose` has none: it runs whichever compose program the person's
  // settings name, whose options are that program's.
  "podman ps": { flags: "-a --all --external -l --latest --ns --no-trunc --noheading -p --pod -q --quiet -s --size", values: "-f --filter --format -n --last --sort -w --watch" },
  "podman images": { flags: "-a --all --digests --history -n --noheading --no-trunc -q --quiet", values: "-f --filter --format --sort" },
  "podman logs": { flags: "--color -f --follow -l --latest -n --names -t --timestamps", values: "--since --tail --until" },
  "podman version": { values: "-f --format" },
  "podman info": { values: "-f --format" },

  // `-o` names how it prints, and its file kinds are looked at by `readsTemplateFile`
  "kubectl get": kubectl({
    flags: "-A --all-namespaces --allow-missing-template-keys --ignore-not-found --no-headers --output-watch-events -R --recursive --server-print --show-kind --show-labels --show-managed-fields -w --watch --watch-only",
    values: "--chunk-size --field-selector -L --label-columns -o --output -l --selector --sort-by --subresource --template",
  }),
  "kubectl describe": kubectl({ flags: "-A --all-namespaces -R --recursive --show-events", values: "--chunk-size -l --selector" }),
  // `--insecure-skip-tls-verify-backend` does not check the kubelet's certificate
  "kubectl logs": kubectl({
    flags: "--all-containers --all-pods -f --follow --ignore-errors --prefix -p --previous --timestamps",
    values: "-c --container --limit-bytes --max-log-requests --pod-running-timeout -l --selector --since --since-time --tail",
  }),
  "kubectl explain": kubectl({ flags: "-R --recursive", values: "--api-version -o --output" }),
  "kubectl version": kubectl({ flags: "--client", values: "-o --output" }),
  // `--show-secrets` prints a Secret's values in the diff, and `-k` builds a kustomization, whose remote bases are
  // fetched from any address its file names
  "kubectl diff": kubectl({
    flags: "--force-conflicts --prune -R --recursive --server-side --show-managed-fields",
    values: "--concurrency --field-manager -f --filename --prune-allowlist -l --selector",
  }),

  // `terraform plan` and `tofu plan` had lists here until item 293: the owner decided on 6 Dec 2026 that a plan, which runs
  // the project's own configuration and reaches the network with the person's sign-ins, is not a read, so it asks with
  // any option (`deploy.ts`)
  "terraform validate": { long1: true, flags: "-json -no-color -no-tests -query -help", values: "-test-directory -var -var-file" },
  "terraform show": { long1: true, flags: "-no-color -help" },
  // OpenTofu 1.13.11's own (item 234b), from its argument definitions in its source (`internal/command/arguments` at
  // 6658f545), since it is not installed on the Mac that built them; Go's flags parse them, as terraform's. What terraform's
  // leave out is left out here too, and besides: `-show-sensitive`, which prints the sensitive values the state holds;
  // `-json-into`, which writes its JSON into a file. `-lint` and `-deprecation` only choose which warnings it prints, and
  // show's `-state`, `-plan`, `-config` and `-module` what it shows.
  "tofu validate": {
    long1: true,
    flags: "-json -no-color -no-tests -compact-warnings -consolidate-warnings -consolidate-errors -concise -help",
    values: "-test-directory -var -var-file -deprecation -lint",
  },
  "tofu show": {
    long1: true,
    flags: "-no-color -compact-warnings -consolidate-warnings -consolidate-errors -concise -state -config -help",
    values: "-plan -module -var -var-file -deprecation",
  },

  "helm list": helm({
    flags: "-q --short --no-headers -d --date -r --reverse -a --all --uninstalled --superseded --uninstalling --deployed --failed --pending -A --all-namespaces",
    values: "--time-format -m --max --offset -f --filter -l --selector -o --output",
  }),
  "helm status": helm({ flags: "--show-desc --show-resources", values: "--revision -o --output" }),
  // Left out: `--dependency-update` fetches the chart's dependencies into its folder, `--enable-dns` lets a template look
  // names up, `--set-file` reads a file, `--post-renderer-args` are a program's, and `--name-template` is rendered with
  // every function of sprig, `env` among them (`pkg/action/install.go`), which the chart's own templates are not given.
  "helm template": helm({
    flags:
      "--include-crds --skip-tests --is-upgrade --validate --devel --skip-crds --skip-schema-validation --disable-openapi-validation --no-hooks -g --generate-name --hide-secret",
    values: `-s --show-only --kube-version -a --api-versions ${HELM_SET} --version --description --timeout`,
    optional: "--dry-run",
  }),
  "helm lint": helm({ flags: "--strict --with-subcharts --quiet --skip-schema-validation", values: `--kube-version ${HELM_SET}` }),
};

/** A count written as an option (`head -5`, `strings -8`): BSD's head, tail and strings take one, bundled as digits. */
const DIGITS = "-0 -1 -2 -3 -4 -5 -6 -7 -8 -9";

/** md5sum and the other `*sum` names, which macOS's md5 takes too (md5(1)). Left out: `-c` and `--check`, which read the
 *  files a list of sums names, a list no path check reaches. */
const SUM = { flags: "-b -t -w -z --binary --help --ignore-missing --quiet --status --strict --tag --text --version --warn --zero" };

// ---- the other everyday reads (item 287) -----------------------------------------------------------------------------
//
// The owner answered on 6 Dec 2026 that everything that goes alone is read from an allow-list of its options (item 287,
// item 112's question). Until then the reads below went alone with any option but the few their reading looked for, so
// each now has a list read from its own manual on the Mac that built it (macOS 27, `man <name>`, its SYNOPSIS and
// OPTIONS, BSD's options), and a read with no list here (tree, fd, tac, true) takes no option at all: any other option asks.
// Left out, and why, where an option of the manual is not on its list: `--libxo` (du, df, wc, uptime), whose arguments
// can name a file it writes; hexdump's `-f` and file's `-f`, `-m` and `-M`, which read a file named only as an option's
// value; and lsof's `+`-forms, which this reader does not take as options. Nothing on a list writes, runs a program or
// reaches the network. A GNU system (`where.gnu`) has none of these lists, so there every option of theirs asks.
const MORE_READ_OPTIONS: Record<string, Known> = {
  head: { flags: DIGITS, values: "-n -c" },
  tail: { flags: `-F -f -r -q -v ${DIGITS}`, values: "-b -c -n" },
  wc: { flags: "-L -c -l -m -w" },
  diff: {
    flags: [
      "-a -B -b -d -i -l -N -P -p -r -s -T -t -w -W -c -e -f -n -q -u -y --brief --ed --expand-tabs --forward-ed",
      "--ignore-all-space --ignore-blank-lines --ignore-case --ignore-space-change --initial-tab --minimal --new-file",
      "--no-dereference --no-ignore-file-name-case --normal --paginate --rcs --recursive --report-identical-files",
      "--show-c-function --side-by-side --speed-large-files --strip-trailing-cr --suppress-common-lines --text",
      "--unidirectional-new-file --unified --context --width --help --version",
    ].join(" "),
    values: "-A --algorithm --color --changed-group-format --tabsize -I --ignore-matching-lines -F --show-function-line -L --label -C -U -D --ifdef -S --starting-file -X --exclude-from -x --exclude",
  },
  cmp: { flags: "-l -s -x -b -h -z", values: "--ignore-initial --bytes" },
  comm: { flags: "-1 -2 -3 -i" },
  cut: { flags: "-n -s -w", values: "-b -c -f -d" },
  tr: { flags: "-C -c -s -u -d" },
  nl: { flags: "-p", values: "-b -d -f -h -i -l -n -s -v -w" },
  fold: { flags: "-b -s", values: "-w" },
  rev: {},
  uniq: { flags: "-c -d -i -u --count --repeated --ignore-case --unique", values: "-f -s --skip-fields --skip-chars", optional: "-D --all-repeated" },
  // `xxd -h`, as installed (2025-08-24), read through `xxdWords`, since xxd never bundles. `-r` is on no list (item 287b,
  // the second review of #1221): it writes the bytes a dump describes into the file it is given
  xxd: { flags: "-a -b -C -E -e -h -i -u -d -v -p", values: "-c -g -l -n -o -s -R" },
  // less(1) on this Mac, short forms only. Left out: `-k` (a key file binds keys to commands) and `-t` and `-T` (a tags
  // file). `-o` and `-O` copy what it shows into the file they name, which makes it a change (item 287b); their long
  // forms are not on the list, so they ask
  less: { flags: "-a -A -B -c -C -d -e -E -f -F -g -G -i -I -J -K -L -m -M -n -N -q -Q -r -R -s -S -u -U -V -w -W -X -~", values: "-b -D -h -j -p -P -x -y -z -#", outputs: "-o -O" },
  more: { flags: "-a -A -B -c -C -d -e -E -f -F -g -G -i -I -J -K -L -m -M -n -N -q -Q -r -R -s -S -u -U -V -w -W -X -~", values: "-b -D -h -j -p -P -x -y -z -#", outputs: "-o -O" },
  basename: { flags: "-a", values: "-s" },
  dirname: {},
  realpath: { flags: "-q" },
  readlink: { flags: "-f -n" },
  stat: { flags: "-F -L -n -q -l -r -s -x", values: "-f -t" },
  which: { flags: "-a -s" },
  type: { flags: "-a -f -m -p -P -s -S -t -w" },
  uname: { flags: "-a -m -n -o -p -r -s -v" },
  pwd: { flags: "-L -P" },
  whoami: {},
  sleep: {},
  id: { flags: "-A -F -G -P -g -n -p -r -u" },
  hostname: { flags: "-f -s -d" },
  sw_vers: { flags: "--productName --productVersion --productVersionExtra --buildVersion" },
  uptime: {},
  date: { flags: "-j -n -R -u", values: "-z -r -f -v", optional: "-I" },
  // test's and `[`'s words that start with `-` are its tests and operators, each only a question about a file or a value
  test: { long1: true, flags: "-b -c -d -e -f -g -h -k -n -p -r -s -t -u -w -x -z -L -O -G -S -nt -ot -ef -eq -ne -gt -ge -lt -le -a -o" },
  "[": { long1: true, flags: "-b -c -d -e -f -g -h -k -n -p -r -s -t -u -w -x -z -L -O -G -S -nt -ot -ef -eq -ne -gt -ge -lt -le -a -o" },
  du: { flags: "-A -c -l -n -x -H -L -P -g -h -k -m -a -s", values: "-d -B -I -t" },
  df: { flags: "-b -g -H -h -k -m -P -a -c -I -i -l -n -Y -,", values: "-T -t" },
  column: { flags: "-t -x", values: "-c -s" },
  od: { flags: "-a -B -b -c -D -d -e -F -f -H -h -I -i -L -l -O -o -s -v -X -x", values: "-A -j -N -t" },
  hexdump: { flags: "-b -c -C -d -o -v -x", values: "-e -n -s" },
  strings: { flags: `-a -o ${DIGITS}`, values: "-t -n" },
  // `-C` (`--compile`) writes a magic.mgc into the folder it runs in, which makes it a change (item 287b)
  file: { flags: "-b -c -d -D -h -i -I -k -L -n -N -p -r -s -v -z --exclude-quiet --extension --mime-encoding --mime-type --help", values: "-P", changes: "-C --compile" },
  md5: { flags: "-p -q -r -t -x", values: "-c -s" },
  md5sum: SUM,
  sha1sum: SUM,
  sha256sum: SUM,
  shasum: {
    flags: "-0 -b -p -q -s -t -U -v -w --01 --binary --help --ignore-missing --quiet --status --strict --tag --text --UNIVERSAL --version --warn",
    values: "-a --algorithm",
  },
  // `-E`, every program's environment, is read before the list (`thisMac`)
  ps: { flags: "-A -a -C -c -e -f -h -j -l -M -m -r -S -T -v -w -X -x -L", values: "-O -o -G -g -u -p -t -U" },
  lsof: { flags: "-a -b -l -n -P -t -U -V -w -R", values: "-p -c -u -s -F -d -g", optional: "-i -T" },
};

for (const [name, k] of Object.entries(MORE_READ_OPTIONS)) READ_OPTIONS[name] = k;

// ---- sort (item 287b) -------------------------------------------------------------------------------------------------
//
// sort 2.3-Apple, as macOS 27.3 has it (`man sort`); which of its long options take their value only when it is joined
// was tried on this Mac: `--check` does (`--check quiet` reads a file named quiet), and `--parallel`, which the manual
// writes with no value, takes the next word. `-o` and `--output` write what it sorts into the file they name, a change
// whose path is checked as any path is. Left out, so they ask: `-T` and `--temporary-directory`, which write its temporary
// files into the folder they name; `--compress-program`, which runs a program; `--random-source`, which reads the file it
// names behind an `=`; and `--files0-from`, which reads the files to sort from a file no path check reaches. A GNU system
// has no list for it, so there every option asks.
READ_OPTIONS.sort = {
  flags: [
    "-c -C -m --merge -u --unique -s -b --ignore-leading-blanks -d --dictionary-order -f --ignore-case -g",
    "--general-numeric-sort -h --human-numeric-sort -i --ignore-nonprinting -M --month-sort -n --numeric-sort -R",
    "--random-sort -r --reverse -V --version-sort -z --zero-terminated --debug --radixsort --mergesort --qsort --heapsort",
    "--mmap --version --help",
  ].join(" "),
  values: "-S --buffer-size -k --key -t --field-separator --batch-size --parallel --sort",
  optional: "--check",
  outputs: "-o --output",
};

/** The programs read from their own list wherever they stand: the others here are read by their family's reading. */
export const LISTED_READS = new Set(["cat", "ls"]);

/** Whether every option of a read is on its list (item 234). A key with no list takes none. An option that writes (item
 *  287b: less's `-o`, file's `-C`, sort's `-o`) is not one a read takes, so it is not on the list for this question. */
export const readOptions = (key: string, args: readonly string[]) => readKind(key, args) === null;

/** A word of xxd longer than its option that xxd reads as `optionsOf` does: a number joined to `-c`, `-g`, `-l`, `-o` or
 *  `-s`, or a colour joined to `-R`. */
const XXD_JOINED = /^-([cglos](0x[0-9a-fA-F]+|[0-9]+)|R(always|auto|never))$/;

/** xxd's options that take a value (its list's `values`). */
const XXD_VALUES = new Set(["-c", "-g", "-l", "-n", "-o", "-s", "-R"]);

/** xxd's words as its list reads them, or null when one asks (item 287b, the second review of #1221). xxd reads an option
 *  by its first two letters and never bundles (tried on this Mac): `-rn` is `-r` and `-pc` is `-p` (`xxd -pc /dev/null
 *  package.json` empties package.json, the file it writes, whose name was read as one it reads), and a value option
 *  written longer (`-cols`, `-len`, `-name`, `-seek`) takes the next word. So a word longer than its option goes only as a
 *  value joined to its option (`XXD_JOINED`); the help's own `-ps` asks, as it did before. xxd also stops reading options
 *  at its first file, or at `-` for the standard input, and takes the next word as the file it writes whatever it is
 *  (item 287b, the third review of #1221): `xxd src/a.bin -p` writes a file named `-p` (tried on this Mac). So the words
 *  from the first file on are files, after a `--` for `optionsOf`, and one after the first that starts with `-`, but `-`
 *  alone for the standard output, asks. A value option written apart takes the next word whatever it is, so that word is
 *  its value, never the first file. */
function xxdWords(args: readonly string[]): string[] | null {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (w === "--") return [...out, ...args.slice(i)];
    if (!w.startsWith("-") || w === "-") {
      const files = args.slice(i);
      return files.slice(1).some((f) => f.startsWith("-") && f !== "-") ? null : [...out, "--", ...files];
    }
    if (w.length > 2 && !XXD_JOINED.test(w)) return null;
    out.push(w);
    if (XXD_VALUES.has(w) && i + 1 < args.length) out.push(args[++i]);
  }
  return out;
}

/** The words a read's list reads: xxd's as `xxdWords` gives them, every other's as they are. */
const listWords = (key: string, args: readonly string[]) => (key === "xxd" ? xxdWords(args) : [...args]);

/** What a read's options make of it (item 287b): null when each is on its list and none writes, `change` when each is on
 *  its list and one writes a file (less's `-o`, file's `-C`, sort's `-o`), `unknown` when one is not on its list. */
export const readKind = (key: string, args: readonly string[]) => {
  const words = listWords(key, args);
  return words === null ? "unknown" : optionsOf({ ...READ_OPTIONS[key], literal: true }, words);
};

/** The values a read's options `names` take, read with its list (`valuesOf`). */
export const readValues = (key: string, args: readonly string[], names: string) => valuesOf(READ_OPTIONS[key] ?? {}, args, names);

/** The words of a read that are no option and no option's value, read with its list (item 234b): what it names. */
export function readOperands(key: string, args: readonly string[]): string[] {
  const words = listWords(key, args);
  // words its list cannot read are each counted, so a file they write is never missed
  if (words === null) return [...args];
  const out: string[] = [];
  optionsOf({ ...READ_OPTIONS[key], literal: true }, words, false, undefined, (w) => out.push(w));
  return out;
}

/** Whether a read's options set one of the flags `names`, read with its list (item 287b): as the program reads its words,
 *  so a flag bundled with others counts (`-nd`), and one that is an option's value (`git clean -e -n`) or follows `--`
 *  does not. None counts while an option is not on the list, since the words after it cannot be read. */
export function readFlag(key: string, args: readonly string[], names: string): boolean {
  const want = optionNames(names);
  let set = false;
  const kind = optionsOf({ ...READ_OPTIONS[key], literal: true }, args, false, undefined, undefined, (n) => {
    if (want.has(n)) set = true;
  });
  return set && kind !== "unknown";
}

/** A pretty format's `%G` placeholders (`%G?`, `%GS`, `%GK`, …), with the `+`, `-` or space git lets stand between `%` and a
 *  placeholder (`%+G?`), and for-each-ref's `%(signature)` atoms, a tag's dereferenced `%(*signature)` among them. */
const SIGNATURE_FORMAT = /%[+\- ]?G|%\(\*?signature/;

/** A branch or tag listing's sort key that is the signature atom (git-for-each-ref(1)), which git checks to sort by: with
 *  its descending `-`, its version `v:` or `version:` and its dereferenced `*`, alone or with a field (`signature:grade`). */
const SIGNATURE_SORT = /^-?(?:v:|version:)?\*?signature(?::|$)/;

/** Whether a git read asks it to check a signature, which runs the program the person's settings name for one
 *  (`gpg.program`, or ssh-keygen for an SSH key): a format's signature placeholders or atoms in `--format`, `--pretty` or
 *  shortlog's `--group=format:`, or a listing's `--sort` by the signature (CodeRabbit on #278). Every word is looked at for a
 *  format, a pattern too, since reading too much into one only asks more. */
export const verifiesSignature = (args: readonly string[]) =>
  args.some((w, i) => SIGNATURE_FORMAT.test(w) || (w.startsWith("--sort=") && SIGNATURE_SORT.test(w.slice("--sort=".length))) || (w === "--sort" && SIGNATURE_SORT.test(args[i + 1] ?? "")));

/** kubectl's output kinds that read a file and print its text (a template, a JSONPath or columns), from a path behind a
 *  second `=` that no path check reaches (`-o go-template-file=/abs`), or one `--template` names. */
export const readsTemplateFile = (output: string) => /^=?(go-template-file|templatefile|jsonpath-file|custom-columns-file)(=|$)/i.test(output);
