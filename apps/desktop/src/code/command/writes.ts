// The options a step that writes, deletes or sends may have (item 287b): the file programs, git's changing subcommands,
// gh's, docker's and cargo's, each read from its own manual or `--help` on the Mac that built them.
// Its own file because the lists are long and are changed by reading a program's own help, as `reads.ts` is for the reads.
import { optionNames, optionsOf, type Known } from "./options";

// ---- why there are lists here (item 287b) ------------------------------------------------------------------------------
//
// The owner answered on 6 Dec 2026 that only listed options go without an ask, and none widens what goes without one (item
// 112's question, item 287). A change, an install, a delete and a push go alone at the dial's higher levels, so each is
// read from a list of its options too, as the reads are: an option nobody has read may run a program (`cargo build --config
// build.rustc-wrapper=…`, `docker build --ssh`, a merge strategy that is a program of its own), send a file somewhere
// (`gh pr create --attach`), delete what the step does not name (`rsync --delete`, `docker compose down -v`) or reach the
// network (`python -m venv --upgrade-deps`). Each list was read on macOS 27.3 (git 2.54.0 `git <sub> -h`, gh 2.106.1
// `gh help <command>`, Docker 29.10.2 and Compose 5.8.1 `--help`, cargo 1.100.1 and rustfmt 1.11.0 `--help`, Python 3.9.6
// `python3 -m venv --help`, and the BSD manuals of the file programs, bsdtar 3.5.3, Info-ZIP's zip 3.0 and openrsync). A
// program with no list here takes no option at all, and on a GNU system (`where.gnu`) the file programs have none, since
// their options were not read there. Every list is matched as written (`literal`): a shortened name asks.

/** The file programs (macOS's own manuals). Left out, and why: cp's `-s` and `-l` (a link makes a later change land where
 *  it leads); cp's and chmod's `-H` and `-L`, which follow the links they meet (a copy then reads, and a mode change
 *  writes, wherever a link inside the project leads, outside it too, where no path check looks), as rsync's and tar's are
 *  left out below; install's `-s` (it runs strip), `-l` (links) and its owner, group, flags, destination and log options; gzip's
 *  and gunzip's `-N` (the name it writes comes from inside the archive) and `-S` (with a suffix of its own, the file gunzip
 *  writes is no longer the archive's name with `.gz` taken off, which the check of a protected path reads); rsync's deletes
 *  (`--delete` and its kinds, `--remove-source-files`, `--max-delete`, `--force`), its programs and network (`-e`, `--rsh`,
 *  `--rsync-path`, `--address`, `--port`, `--password-file`, `--no-motd`), the files it reads or writes elsewhere
 *  (`--files-from`, `--exclude-from`, `--include-from`, `--log-file`, the batch files, `-T`, `--backup-dir`, `--partial-dir`,
 *  `--link-dest` and the other folders it compares with), `-C` (it reads `~/.cvsignore` and a variable), its filter rules,
 *  which can read any file (`-f`, `-F`), its link following (`-L`, `-k`, `-K`, `--copy-unsafe-links`, and
 *  `--no-implied-dirs`, which follows a folder's link on the other side), and `--inplace` and `--append`, which write
 *  through a hard link into whatever else it names; tar's `-C` (the names after it are read from that folder, not the one
 *  the check reads them from), its compressions that run a program of their own (`--lz4`, `--zstd`, `--lzop`, `--lrzip`,
 *  `-a`), its program and option settings (`--use-compress-program`, `--options`, `--passphrase`), the lists it reads
 *  (`-T`, `-X`), absolute names (`-P`), link following (`-h`, `-L`, `-H`) and what only an extract takes, an extract itself
 *  asking already; zip's `-m` (it deletes what it packs), `-T` and `-TT` (they run unzip or a command), `-b` (its temporary
 *  file elsewhere), `-O` (another archive), its passwords and its comments read from the input. */
const FILES: Record<string, Known> = {
  tee: { flags: "-a -i" },
  mkdir: { flags: "-p -v", values: "-m" },
  touch: { flags: "-a -c -h -m", values: "-A -r -t -d" },
  cp: { flags: "-R -r -P -f -i -n -a -c -N -p -S -v -X -x" },
  mv: { flags: "-f -i -n -h -v" },
  // a mode that starts with `-` (`-x`, `-wx`) is the mode, and ends chmod's options (`chmodWords`)
  chmod: { flags: "-f -h -v -R -P" },
  install: { flags: "-b -C -c -d -p -S -v", values: "-B -m" },
  truncate: { flags: "-c", values: "-s -r" },
  // `gzip -h` on that Mac (Apple gzip 487.60.2), whose `-L` has no long form there. `-c` (`--stdout`, `--to-stdout`) is
  // left out: it prints what it decompresses, and the key-file refusal reads only a step that reads, so a key file's text
  // would show through a change (`gunzip -c .env.gz`). So is `-r` (`--recursive`, item 287b, the review of #1221): it
  // compresses each file in the folders it names, putting `<name>.gz` in its place, or decompresses each archive there,
  // and none of those names is a word the check of a protected path reads (`gzip -r .` replaces `.claude/settings.json`
  // and every file in `.git`, and `gzip -dr .` writes whatever an archive's name says)
  gzip: {
    flags: [
      "-1 -2 -3 -4 -5 -6 -7 -8 -9 --fast --best -d --decompress --uncompress -f --force -h --help -k --keep -L -l --list",
      "-n --no-name -q --quiet -t --test -V --version -v --verbose",
    ].join(" "),
  },
  // its own lists of patterns end at the next option: the patterns after the first are read as files, which only asks more
  zip: { flags: "-r -q -v -j -u -f -D -X -y -d -0 -1 -2 -3 -4 -5 -6 -7 -8 -9", values: "-x -i" },
  tar: {
    flags: [
      "-c --create -r --append -t --list -u --update -z --gzip --gunzip -j --bzip --bzip2 --bunzip2 -J --xz --lzma -y -Z",
      "--compress --uncompress -v --verbose -B --read-full-blocks -l --check-links -m --modification-time -n --norecurse",
      "--no-recursion -q --fast-read --totals --exclude-vcs --numeric-owner --one-file-system --no-xattrs --no-acls --no-fflags",
      "--no-mac-metadata --posix --help --version",
    ].join(" "),
    values: "-f --file -b --block-size --exclude --include --format --newer --newer-mtime --older --older-mtime --uid --gid --uname --gname --owner --group",
  },
  // openrsync's manual on that Mac, whose `-h` is `--human-readable` and whose `--help` has no short form
  rsync: {
    flags: [
      "-a --archive -r --recursive -l --links -p --perms -t --times -g --group -o --owner -D --devices --specials -v --verbose -q",
      "--quiet -z --compress -h --human-readable -P --partial --progress -n --dry-run -u --update -c --checksum -d --dirs -E",
      "--extended-attributes --executability -H --hard-links -I --ignore-times --size-only --ignore-existing --existing",
      "--ignore-non-existing -m --prune-empty-dirs -O --omit-dir-times -R --relative -S --sparse --stats -W --whole-file -x",
      "--one-file-system --numeric-ids --safe-links --delay-updates --list-only -8 --8-bit-output -y --fuzzy --help -V --version",
    ].join(" "),
    values: "--exclude --include --chmod --max-size --min-size --modify-window --compress-level -B --block-size --bwlimit --checksum-seed",
  },
  rm: { flags: "-d -f -i -I -P -R -r -v -W -x" },
  rmdir: { flags: "-p -v" },
  // unlink takes only `--`, and trash (macOS 15's) its own three
  unlink: {},
  trash: { flags: "-h --help -v --verbose -s --stopOnError" },
};
FILES.gunzip = FILES.gzip;

/** tar's letters that take a value, when its first word is a bundle with no `-` (`tar czf a.tgz src`): each takes the next
 *  word that is left, in order (bsdtar(1), COMPATIBILITY). */
const TAR_TAKES = "bCfIsTX";

/** A tar's words with a first word written without its `-` spelled as the options they are, each value after its letter. */
function tarWords(args: readonly string[]): string[] {
  if (!args.length || args[0].startsWith("-")) return [...args];
  const out: string[] = [];
  let next = 1;
  for (const c of args[0]) {
    out.push(`-${c}`);
    if (TAR_TAKES.includes(c) && next < args.length) out.push(args[next++]);
  }
  return [...out, ...args.slice(next)];
}

/** A chmod mode that starts with `-` (`-x`, `-wx`), which chmod takes for the mode, not for options. */
const CHMOD_MODE = /^-[rwxXstugo]+$/;

/** chmod's options are the words before its mode: a mode may start with `-` (`chmod -x f`, `chmod -R -wx d`, tried on this
 *  Mac), and chmod takes it for the mode, as it does the first word that is no option. macOS's chmod reads no option after
 *  its mode (`chmod 644 -R d` names a file `-R`). */
function chmodWords(args: readonly string[]): string[] {
  const at = args.findIndex((w) => !w.startsWith("-") || w === "-" || w === "--" || CHMOD_MODE.test(w));
  return at < 0 ? [...args] : args.slice(0, at);
}

/** Whether `w` is an option's word: what starts with `-`, but `-` alone, which names the input. */
const isOption = (w: string) => w.startsWith("-") && w !== "-";

/** Whether every option of a file program is on its list (item 287b). unzip takes only the one word that says it lists,
 *  tests or describes (read before this) and no other option. On a GNU system none has a list, since GNU's options were
 *  not read, so any option before `--` asks there, a tar's first word spelled out as its options first. GNU's chmod reads
 *  its options anywhere before `--`, after its mode and its files too (getopt's permutation: `chmod 644 --recursive src`),
 *  so every word there is looked at, and the one exception is a single mode that starts with `-` (`chmod -x f`). */
export function fileOptions(name: string, args: readonly string[], gnu: boolean): boolean {
  if (name === "unzip") return !args.slice(1).some(isOption);
  const words = name === "tar" ? tarWords(args) : name === "chmod" && !gnu ? chmodWords(args) : [...args];
  if (gnu) {
    const end = words.indexOf("--");
    const options = (end < 0 ? words : words.slice(0, end)).filter(isOption);
    return name === "chmod" ? options.length <= 1 && options.every((w) => CHMOD_MODE.test(w)) : options.length === 0;
  }
  return optionsOf({ ...FILES[name], literal: true }, words) === null;
}

// ---- git's changing subcommands (git 2.54.0, `git <sub> -h`) ----------------------------------------------------------
//
// Left out of every list, so they ask: what signs or checks a signature (`-S`, `--gpg-sign`, `--sign`, `--signed`, `-v`
// and `--verify` of a tag, `--verify-signatures`, `-u` and `--local-user` of a tag), which runs gpg or whatever the
// person's settings name; a merge strategy (`-s`, `--strategy`), since one that is not git's own is a program
// (`git-merge-<name>`); what asks for an editor by name or asks as it goes (`-e`, `--edit`, `-i`, `--interactive`, `-p`,
// `--patch`, `--edit-todo`, `--edit-description`, `-c` and `--reedit-message`, `--fixup`, `--squash`), though a step with
// no option can open the person's editor too (a `git commit` with no message on its line; from a terminal, a `git revert`
// or a merge that makes a commit), which no list can leave out; a rebase's `-x` and `--exec`;
// what skips the project's hooks, which may be the check that keeps a key out of a commit (`-n` and `--no-verify` of a
// commit, `--no-verify` of a merge, a rebase, a pull and a push, `--no-post-rewrite`); what reads a message, a list of paths
// or a template from a file (`-F` and `--file` of a merge and a tag, `--pathspec-from-file`); a clean's `-x` and `-X`,
// which delete what git ignores, the keys among it; a stash's `-a` and `--all`, which put what git ignores, the keys among
// it, into a stash commit among git's own objects, where a later step can read or send it (item 287b, the review of
// #1221); what works inside the submodules (`--recurse-submodules`, but a push's,
// which `push` reads and sends live); an upstream set as a branch is made (`--track`, `--set-upstream` of a pull, a
// branch's `-u`); a fetch's `--force`, `--upload-pack`, `--refmap` and `--server-option`; a repository made elsewhere
// (`--separate-git-dir`, `--template`); and update-ref's `--stdin`. A commit's `-F`, `--file`, `-t` and `--template` are on
// its list because the reading marks the message as read from a file (item 120), and such a save always asks. The
// subcommands with no list (clone, notes, bisect, format-patch, gc, prune, filter-branch, filter-repo, the reflog's writes,
// the submodule's and the remote's changes, stash's create and store, worktree's unlock and repair) take no option.
const GIT: Record<string, Known> = {
  "git commit": {
    flags: [
      "-q --quiet -v --verbose --reset-author -s --signoff --no-signoff --no-edit --status --no-status -a --all -i --include",
      "-o --only --verify --dry-run --short --branch --porcelain --long -z --null --amend --no-amend --allow-empty",
      "--allow-empty-message",
    ].join(" "),
    values: "--author --date -m --message -C --reuse-message --trailer --cleanup -F --file -t --template",
    optional: "-u --untracked-files",
  },
  "git add": {
    flags: "-n --dry-run -v --verbose -f --force -u --update --renormalize -N --intent-to-add -A --all --no-all --ignore-removal --no-ignore-removal --refresh --ignore-errors --ignore-missing --sparse",
    values: "--chmod",
  },
  "git mv": { flags: "-v --verbose -n --dry-run -f --force -k --sparse" },
  "git switch": {
    flags: "--guess --no-guess --discard-changes -q --quiet --progress --no-progress -m --merge -d --detach -f --force --overwrite-ignore --no-overwrite-ignore --ignore-other-worktrees --no-track",
    values: "-c --create -C --force-create --conflict --orphan",
  },
  "git checkout": {
    flags: "-l --guess --no-guess --overlay --no-overlay -q --quiet --progress --no-progress -m --merge -d --detach -f --force --overwrite-ignore --no-overwrite-ignore --ignore-other-worktrees -2 --ours -3 --theirs --ignore-skip-worktree-bits --no-track",
    values: "-b -B --conflict --orphan",
  },
  "git restore": {
    flags: "-S --staged --no-staged -W --worktree --no-worktree --ignore-unmerged --overlay --no-overlay -q --quiet --progress --no-progress -m --merge -2 --ours -3 --theirs --ignore-skip-worktree-bits",
    values: "-s --source --conflict",
  },
  "git reset": { flags: "-q --quiet --no-refresh --refresh --mixed --soft --hard --merge --keep -N --intent-to-add" },
  "git clean": { flags: "-q --quiet -n --dry-run -f --force -d", values: "-e --exclude" },
  // a `--no-` form of restore's and rm's own is read by the reading as taking the safe option back, which throws work away
  "git rm": { flags: "-n --dry-run -q --quiet --cached --no-cached -f --force -r --ignore-unmatch --sparse" },
  "git merge": {
    flags: [
      "-n --stat --no-stat --summary --no-summary --compact-summary --squash --no-squash --commit --no-commit --no-edit --ff",
      "--no-ff --ff-only --rerere-autoupdate --no-rerere-autoupdate -v --verbose -q --quiet --abort --quit --continue",
      "--allow-unrelated-histories --progress --no-progress --autostash --no-autostash --overwrite-ignore --no-overwrite-ignore",
      "--signoff --no-signoff --verify --no-log",
    ].join(" "),
    values: "--cleanup -X --strategy-option -m --message --into-name",
    optional: "--log",
  },
  "git rebase": {
    flags: [
      "--keep-base --no-keep-base -q --quiet -v --verbose -n --no-stat --stat --signoff --no-signoff",
      "--committer-date-is-author-date --reset-author-date --ignore-whitespace -f --force-rebase --no-ff --ff --continue --skip",
      "--abort --quit --show-current-patch --apply -m --merge --rerere-autoupdate --no-rerere-autoupdate --autosquash",
      "--no-autosquash --update-refs --no-update-refs --autostash --no-autostash --fork-point --no-fork-point --root",
      "--reapply-cherry-picks --no-reapply-cherry-picks --verify --no-rebase-merges",
    ].join(" "),
    values: "--onto -C --whitespace -X --strategy-option --trailer",
    optional: "-r --rebase-merges",
  },
  "git cherry-pick": {
    flags: "--quit --continue --abort --skip -n --no-commit --commit --no-edit -s --signoff --no-signoff --rerere-autoupdate --no-rerere-autoupdate -x --ff --no-ff --allow-empty --allow-empty-message --keep-redundant-commits",
    values: "--cleanup -m --mainline -X --strategy-option",
  },
  "git revert": {
    flags: "--quit --continue --abort --skip -n --no-commit --commit --no-edit -s --signoff --no-signoff --rerere-autoupdate --no-rerere-autoupdate --reference",
    values: "--cleanup -m --mainline -X --strategy-option",
  },
  // `--rebase` is read only bare: `--rebase=interactive` opens an editor. `-j` and `--jobs` take the next word, though git
  // 2.54's help writes their value as optional: pull hands `--jobs` to fetch alone, before the repository, and fetch takes
  // the next word as its value, so `git pull -j 4 <address>` fetches from the address (tried on this Mac)
  "git pull": {
    flags: [
      "-v --verbose -q --quiet --progress --no-progress -r --rebase --no-rebase -n --stat --no-stat --compact-summary --squash",
      "--no-squash --commit --no-commit --no-edit --ff --no-ff --ff-only --verify --autostash --no-autostash",
      "--allow-unrelated-histories --signoff --no-signoff --no-log --all -a --append -t --tags --no-tags -p --prune --dry-run",
      "-k --keep --unshallow --update-shallow -4 --ipv4 -6 --ipv6 --show-forced-updates --no-show-forced-updates",
      "--no-recurse-submodules",
    ].join(" "),
    values: "--cleanup -X --strategy-option --depth --shallow-since --shallow-exclude --deepen --negotiation-tip -j --jobs",
    optional: "--log",
  },
  // every option that makes a push go live or delete is here, read by `push` as it was, and none that runs a program
  "git push": {
    flags: [
      "-v --verbose -q --quiet --all --branches --mirror -d --delete --tags -n --dry-run --porcelain -f --force",
      "--force-if-includes --no-recurse-submodules --thin --no-thin -u --set-upstream --progress --no-progress --prune",
      "--follow-tags --no-follow-tags --atomic --no-atomic -4 --ipv4 -6 --ipv6 --no-push-option --verify",
    ].join(" "),
    values: "--repo -o --push-option",
    optional: "--force-with-lease --recurse-submodules",
  },
  "git init": { flags: "--bare -q --quiet", values: "-b --initial-branch --object-format --ref-format", optional: "--shared" },
  "git branch": {
    flags: [
      "-v --verbose -q --quiet --unset-upstream -r --remotes -a --all -d --delete -D -m --move -M --omit-empty -c --copy -C -l",
      "--list --show-current --create-reflog --no-create-reflog -f --force -i --ignore-case --no-track --no-color --no-abbrev",
      "--no-column",
    ].join(" "),
    values: "--contains --no-contains --merged --no-merged --sort --points-at --format",
    optional: "--color --abbrev --column",
  },
  "git tag": {
    flags: "-l --list -d --delete -a --annotate -f --force --create-reflog --omit-empty -i --ignore-case --no-column --no-color",
    values: "-m --message --trailer --cleanup --contains --no-contains --merged --no-merged --sort --points-at --format",
    optional: "-n --column --color",
  },
  "git stash push": { flags: "-k --keep-index --no-keep-index -S --staged -q --quiet -u --include-untracked --no-include-untracked", values: "-m --message" },
  "git stash apply": { flags: "-q --quiet --index" },
  "git stash drop": { flags: "-q --quiet" },
  "git worktree add": {
    flags: "-f --force --orphan -d --detach --checkout --no-checkout --lock -q --quiet --no-track --guess-remote --no-guess-remote --relative-paths --no-relative-paths",
    values: "-b -B --reason",
  },
  "git worktree remove": { flags: "-f --force" },
  "git worktree prune": { flags: "-n --dry-run -v --verbose", values: "--expire" },
  "git worktree move": { flags: "-f --force --relative-paths --no-relative-paths" },
  "git worktree lock": { values: "--reason" },
  "git update-ref": { flags: "-d --no-deref --create-reflog", values: "-m" },
};
GIT["git stash save"] = GIT["git stash push"];
GIT["git stash pop"] = GIT["git stash apply"];

// ---- gh's, docker's, cargo's, Python's and Terraform's (item 287b) -----------------------------------------------------
//
// gh 2.106.1 (`gh help <command>`): left out of `pr create` are `--attach` (it uploads the file it names), `--recover` (it
// reads a file), `-e` and `--editor` (an editor), and `-w`, `--web` and `-R`, `--repo`, which `gh` reads before; its `-F`,
// `--body-file`, `-T` and `--template` are on the list because the reading marks the body as read from a file (item 120),
// and such a request always asks. Left out of `pr checkout` are `-f` and `--force` (the local branch reset to the
// request's, its own commits lost), `--recurse-submodules`, `--worktree` (a checkout written elsewhere) and `-R` (a request
// fetched from another repository); of `repo clone`, every word after `--` (git's own options for the clone,
// `--upload-pack` among them). Every gh flag also takes `=true` or `=false`, which the list reads as no flag, so it asks.
//
// docker 29.10.2 with Compose 5.8.1 (`docker <command> --help`): `build` leaves out what pushes or exports the image
// (`--push`, `-o`, `--output`), the secrets, keys and contexts it hands the build (`--secret`, `--ssh`, `--build-context`),
// `--build-arg` (a name with no value hands the build the person's environment variable of that name, which a step of the
// Dockerfile can send anywhere), what writes a file (`--iidfile`, `--metadata-file`), what pulls (`--pull`), the host's
// network and entitlements (`--network`, `--allow`, `--add-host`), and the caches, attestations, policies and builders it
// names. compose's `down` leaves out `-v` and `--volumes`, `--rmi` and `--remove-orphans`, which delete what the command
// does not name; `up` those and `--pull`, `-V`, `--watch`, `--menu` and `-y`, `--yes` (a yes to every prompt, among them
// the one that recreates a volume and loses its data); `build` `--build-arg`, `--print` (the bake file, with the variables
// filled in from the person's environment), `--push`, `--pull`, `--ssh`, `--builder` and its attestations. Of compose's
// other commands and of everything podman does (not installed), no option was read, so they take none.
//
// cargo 1.100.1 and rustfmt 1.11.0 (`--help`): cargo leaves out `--config` (any setting, a wrapper that runs a program
// among them), `-Z`, `--open` (a browser), `--git`, `--registry` and `--base` of `add`, and the unstable `--artifact-dir`,
// `--unit-graph` and `--output-format`. venv (Python 3.9.6) leaves out `--clear` (it deletes what the folder holds) and
// `--upgrade-deps` (it fetches pip and setuptools from PyPI). Terraform 1.15.5's `fmt -help` lists `-list=false` and
// `-write=false`, which a flag written with `=` never matches, so they ask; OpenTofu's was not read.
const CARGO_SHARED = "-v --verbose -q --quiet -h --help --locked --offline --frozen";

const CARGO_BUILD =
  "--future-incompat-report --workspace --all --lib --bins --examples --tests --benches --all-targets --all-features --no-default-features -r --release --keep-going --timings --ignore-rust-version";

const OTHERS: Record<string, Known> = {
  "gh pr create": {
    flags: "-d --draft --dry-run -f --fill --fill-first --fill-verbose --no-maintainer-edit --help",
    values: "-a --assignee -B --base -b --body -F --body-file -H --head -l --label -m --milestone -p --project -r --reviewer -T --template -t --title",
  },
  "gh pr checkout": { flags: "--detach --help", values: "-b --branch" },
  "gh repo clone": { flags: "--no-upstream --help", values: "-u --upstream-remote-name" },
  "docker build": {
    flags: "--check -D --debug --load --no-cache -q --quiet",
    values: "-f --file --label --platform --progress -t --tag --target --call --no-cache-filter",
  },
  "docker compose up": {
    flags: [
      "--abort-on-container-exit --abort-on-container-failure --always-recreate-deps --attach-dependencies --build -d --detach",
      "--dry-run --force-recreate --no-build --no-color --no-deps --no-log-prefix --no-recreate --no-start --quiet-build",
      "--quiet-pull --timestamps --wait",
    ].join(" "),
    values: "--attach --no-attach --exit-code-from -t --timeout --wait-timeout --scale",
  },
  "docker compose down": { flags: "--dry-run", values: "-t --timeout" },
  "docker compose build": { flags: "--check --dry-run --no-cache -q --quiet --with-dependencies", values: "-m --memory" },
  "docker compose start": { flags: "--dry-run --wait", values: "--wait-timeout" },
  "docker compose stop": { flags: "--dry-run", values: "-t --timeout" },
  "docker compose restart": { flags: "--dry-run --no-deps", values: "-t --timeout" },
  "docker rm": { flags: "-f --force -l --link -v --volumes" },
  "docker rmi": { flags: "-f --force --no-prune", values: "--platform" },
  "docker system prune": { flags: "-a --all -f --force --volumes", values: "--filter" },
  "docker image prune": { flags: "-a --all -f --force", values: "--filter" },
  "docker container prune": { flags: "-f --force", values: "--filter" },
  "docker volume prune": { flags: "-a --all -f --force", values: "--filter" },
  "docker volume rm": { flags: "-f --force" },
  // Go's flags, each one word after one dash or two, as `terraform validate`'s in `reads.ts`
  "terraform fmt": { long1: true, flags: "-diff -check -no-color -recursive" },
  "cargo build": {
    flags: `${CARGO_SHARED} ${CARGO_BUILD}`,
    values: "--message-format --color --exclude -F --features --profile -j --jobs --target-dir -m --manifest-path",
    optional: "-p --package --bin --example --test --bench --target",
  },
  "cargo doc": {
    flags: `${CARGO_SHARED} --no-deps --document-private-items --workspace --all --all-features --no-default-features --lib --bins --examples --keep-going -r --release --timings --ignore-rust-version`,
    values: "--message-format --color --exclude -F --features -j --jobs --profile --target-dir -m --manifest-path",
    optional: "-p --package --bin --example --target",
  },
  "cargo fmt": { flags: "-q --quiet -v --verbose --version --all --check -h --help", values: "-p --package --manifest-path --message-format" },
  // what `cargo fmt` hands rustfmt after `--`: `--backup`, `--emit`, `--config`, `--config-path` and `--print-config` are
  // left out, since each writes or reads a file or sets what it does
  rustfmt: { flags: "--check -l --files-with-diff -v --verbose -q --quiet", values: "--edition --style-edition --color" },
  // `-p` and `--package` take the next word, though their help writes the value as optional: clap takes one there when it
  // is no option, and without one cargo add and remove stop with an error and change nothing (tried on this Mac), so
  // `cargo add -p web serde` adds one package, serde, to the member named web
  "cargo add": {
    flags: `${CARGO_SHARED} --no-default-features --default-features --optional --no-optional --public --no-public -n --dry-run --ignore-rust-version --dev --build`,
    values: "-F --features --rename --color -m --manifest-path --path --branch --tag --rev --target -p --package",
  },
  "cargo remove": { flags: `${CARGO_SHARED} -n --dry-run --dev --build`, values: "--color --target -m --manifest-path -p --package" },
  "cargo update": { flags: `${CARGO_SHARED} -n --dry-run --recursive -w --workspace --ignore-rust-version`, values: "--precise --color -m --manifest-path" },
  "cargo clean": {
    flags: `${CARGO_SHARED} --doc -n --dry-run --workspace -r --release`,
    values: "--color --profile --target-dir -m --manifest-path",
    optional: "-p --package --target",
  },
  "python -m venv": { flags: "-h --help --system-site-packages --symlinks --copies --upgrade --without-pip", values: "--prompt" },
};

// the same commands under their longer names (their help names each the other's alias)
OTHERS["docker image rm"] = OTHERS["docker rmi"];
OTHERS["docker container rm"] = OTHERS["docker rm"];

const WRITE_OPTIONS: Record<string, Known> = { ...GIT, ...OTHERS };

/** Whether every option of a step that writes, deletes or sends is on its list (item 287b). A key with no list takes no
 *  option at all. */
export const writeOptions = (key: string, args: readonly string[]) => optionsOf({ ...WRITE_OPTIONS[key], literal: true }, args) === null;

/** The words of such a step that are no option and no option's value, read with its list: what it names. */
export function writeOperands(key: string, args: readonly string[]): string[] {
  const out: string[] = [];
  optionsOf({ ...WRITE_OPTIONS[key], literal: true }, args, false, undefined, (w) => out.push(w));
  return out;
}

/** The values the options `names` take in such a step, read with its list as the program reads them (item 287b): joined,
 *  bundled after a flag (`gh pr create -dF body.md`), or the next word, and never a word that is another option's value. */
export function writeValues(key: string, args: readonly string[], names: string): string[] {
  const want = optionNames(names);
  const out: string[] = [];
  optionsOf({ ...WRITE_OPTIONS[key], literal: true }, args, false, (n, value) => {
    if (want.has(n)) out.push(value);
  });
  return out;
}
