// Item 234: the everyday reads (cat, ls, and the reads of git, gh, docker, kubectl, terraform and helm) are read from a
// list of the options each program takes harmlessly (`command/reads.ts`), as item 116 did for the checks. A read goes
// alone only when every option it has is on its program's list; any other option asks. Each row is a command and the
// verdict Kit's dial must give it at its lowest level, Asks every time: `alone` (a read that names nothing outside the
// project) or `ask`. The `ask` rows each went alone before item 234 unless a comment says otherwise
// (`docs/decisions/234-ask-holes.md` has the run against the deny-lists), and the `alone` rows are the plain reads beside
// them, which must not start to ask.
import { describe, expect, it } from "vitest";
import { kitDecide } from "@manut/member-grants";
import { readCommand, type Where } from "./command";
import { ON_THIS_MAC } from "./ask";

const root = "/Users/fon/northlight-portal";
const at: Where = { cwd: root, root, home: "/Users/fon", branch: "kit/promptpay-qr" };

type Want = "alone" | "ask";
type Row = [line: string, want: Want];

const verdict = (line: string): Want => {
  const c = readCommand(line, at);
  return kitDecide({ action: c.action, outside: c.outside.length > 0 }, "asks_every_time", ON_THIS_MAC, 0).answer === "alone" ? "alone" : "ask";
};

/** Every row that does not get its verdict, so one run names them all. */
const wrong = (rows: Row[]) => rows.filter(([line, want]) => verdict(line) !== want).map(([line, want]) => `${line}: ${verdict(line)}, not ${want}`);

const TABLE: Record<string, Row[]> = {
  // BSD cat as this Mac has it (`man cat`): -b -e -l -n -s -t -u -v, none of which writes or runs anything
  cat: [
    ["cat -n a.txt", "alone"],
    ["cat -vet a.txt", "alone"],
    ["cat -b -s -u a.txt", "alone"],
    ["cat -l a.txt", "alone"],
    ["cat -- -n", "alone"],
    // GNU cat's long options and letters this Mac's cat does not take: not read here, so they ask
    ["cat --number a.txt", "ask"],
    ["cat -A a.txt", "ask"],
    ["cat -o out.txt a.txt", "ask"],
  ],
  // BSD ls (`man ls`): its letters, `-D format` and `--color[=when]`
  ls: [
    ["ls -la", "alone"],
    ["ls -lah src", "alone"],
    ["ls -1 src", "alone"],
    ["ls -R src", "alone"],
    ["ls -lt --color=auto src", "alone"],
    ["ls -lD '%F %T' src", "alone"],
    ["ls -lO@e src", "alone"],
    // GNU ls's long options, and what this Mac's ls does not take
    ["ls --hyperlink=always src", "ask"],
    ["ls --group-directories-first", "ask"],
    ["ls -Z src", "ask"],
    ["ls --no-color src", "ask"],
  ],
  // git 2.54 (Apple) and 2.56.1 (Homebrew): each subcommand's `-h`, and git-log(1) and git-diff(1) for the revision and
  // diff options
  git: [
    ["git log --oneline --decorate -n 20", "alone"],
    ["git log --stat --no-merges --since=1.week", "alone"],
    ["git log -S checkout -p", "alone"],
    ["git log --format='%h %an %s'", "alone"],
    ["git log -L 1,20:src/a.ts", "alone"],
    ["git log --graph --pretty=oneline --abbrev-commit -15", "alone"],
    ["git show --name-only HEAD", "alone"],
    ["git show HEAD:package.json", "alone"],
    ["git diff --cached --name-only", "alone"],
    ["git diff --word-diff=color", "alone"],
    ["git diff -M50% --stat=120", "alone"],
    ["git diff --no-ext-diff --no-textconv", "alone"],
    ["git diff --no-index src/a.ts src/b.ts", "alone"],
    ["git status -sb", "alone"],
    ["git status --porcelain=v2 -uno", "alone"],
    ["git blame -L 10,20 -w src/a.ts", "alone"],
    ["git ls-files -o --exclude-standard", "alone"],
    ["git ls-tree -r --name-only HEAD", "alone"],
    ["git rev-parse --show-toplevel", "alone"],
    ["git rev-parse --short HEAD", "alone"],
    ["git describe --tags --abbrev=0", "alone"],
    ["git describe --dirty --always", "alone"],
    ["git shortlog -sne", "alone"],
    ["git cat-file -p HEAD", "alone"],
    ["git merge-base --is-ancestor main HEAD", "alone"],
    ["git name-rev --name-only HEAD", "alone"],
    ["git check-ignore -v build/x.js", "alone"],
    ["git count-objects -vH", "alone"],
    ["git grep -n -i -e foo -- src", "alone"],
    ["git grep -3 foo", "alone"],
    ["git reflog", "alone"],
    ["git reflog show --oneline -5", "alone"],
    ["git reflog list", "alone"],
    ["git stash list --oneline", "alone"],
    ["git stash show -p --stat", "alone"],
    ["git worktree list --porcelain", "alone"],
    ["git remote show -n origin", "alone"],
    ["git remote get-url --push origin", "alone"],
    ["git submodule status --recursive", "alone"],
    ["git help -a", "alone"],
    ["git version --build-options", "alone"],
    ["git clean -n -d", "alone"],
    ["git archive --format=tar HEAD", "alone"],
    ["git shortlog -sn --group=author", "alone"],
    ["git branch --format='%(refname:short)'", "alone"],
    ["git log -m -p --first-parent", "alone"],
    ["git branch --sort=-committerdate", "alone"],
    ["git tag -l --sort=-v:refname", "alone"],
    ["git log -1 --format='%h%+b'", "alone"],
    // a program the person's settings name for a diff (`diff.external`, a driver's textconv) or a signature (gpg)
    ["git log -p --ext-diff", "ask"],
    ["git show --ext-diff HEAD", "ask"],
    ["git diff --ext-diff", "ask"],
    ["git stash show --ext-diff", "ask"],
    ["git log -p --textconv", "ask"],
    ["git grep --textconv foo", "ask"],
    ["git cat-file --textconv HEAD:logo.svg", "ask"],
    ["git cat-file --filters HEAD:a.txt", "ask"],
    ["git log --show-signature -1", "ask"],
    ["git stash list --show-signature", "ask"],
    ["git log --format='%h %G?'", "ask"],
    ["git log --pretty=format:%GK", "ask"],
    ["git show -s --format=%GS HEAD", "ask"],
    // shortlog's `--group=format:` takes a log's format, and a branch or a tag listing's `--format` for-each-ref's
    // `%(signature)` atoms, each of which checks a signature with gpg
    ["git shortlog -sn --group=format:%GK", "ask"],
    ["git branch --format='%(signature:grade) %(refname:short)'", "ask"],
    ["git tag -l --format='%(signature)'", "ask"],
    // the same behind a placeholder's `+`, `-` or space, a tag's dereferenced atom, and a sort key, which git reads as an
    // atom with its descending `-`, its version `v:` and its `*` (CodeRabbit on #278)
    ["git log -1 --format='%+G?'", "ask"],
    ["git log -1 --format='%-G?'", "ask"],
    ["git log -1 --format='% G?'", "ask"],
    ["git tag -l --format='%(*signature)'", "ask"],
    ["git branch --list --sort=signature:grade", "ask"],
    ["git branch --sort=-signature", "ask"],
    ["git tag -l --sort='*signature:key'", "ask"],
    ["git tag -l --sort v:signature", "ask"],
    // a merge redone, which runs the merge driver the person's settings name for a file (`merge.<driver>.driver`)
    ["git log -p --remerge-diff", "ask"],
    ["git log --diff-merges=remerge -p", "ask"],
    // `core.alternateRefsCommand` is run for the alternates' refs
    ["git log --alternate-refs", "ask"],
    // a browser, a manual page viewer or info, each a program `git help` starts
    ["git help --web log", "ask"],
    ["git help -w log", "ask"],
    ["git help -m log", "ask"],
    ["git help -i log", "ask"],
    // git 2.54's and 2.56's reflog writes and drops entries: only `expire` and `delete` were looked for
    ["git reflog drop --all", "ask"],
    ["git reflog write refs/heads/kit/x 1a2b3c4 5d6e7f8 moved", "ask"],
    // interactive with a dry run, and options nobody read
    ["git clean -n -i", "ask"],
    ["git status --frobnicate", "ask"],
    ["git blame --frobnicate src/a.ts", "ask"],
    ["git ls-files --frobnicate", "ask"],
    // a value option never takes a word that starts with `-` (item 120): the option after it is read as the option it is
    ["git log -n --ext-diff", "ask"],
  ],
  // gh 2.103.3: each read subcommand's `--help`
  gh: [
    ["gh pr list --state merged --limit 5", "alone"],
    ["gh pr list -s open -L 10 --json number,title", "alone"],
    ["gh pr view 12 --json title --jq .title", "alone"],
    ["gh pr view 12 --comments", "alone"],
    ["gh pr checks 12 --watch --fail-fast", "alone"],
    ["gh pr diff 12 --name-only", "alone"],
    ["gh pr diff 12 --patch --color never", "alone"],
    ["gh issue view 3 --comments", "alone"],
    ["gh issue list --label bug -L 20", "alone"],
    ["gh run view 123 --log-failed", "alone"],
    ["gh run list --workflow ci.yml --branch main --limit 3", "alone"],
    ["gh release list --limit 3", "alone"],
    ["gh release view v1.0.0 --json tagName", "alone"],
    ["gh workflow view ci.yml --yaml", "alone"],
    ["gh repo view --json name,description", "alone"],
    ["gh search issues checkout --state open", "alone"],
    ["gh search prs --author fon --merged", "alone"],
    ["gh status -o northlight", "alone"],
    // gh's own jq sees its environment (go-gh's `WithEnvironLoader`), so `$ENV` and `env` print every key it was given
    ["gh pr list --json number --jq '$ENV'", "ask"],
    ["gh pr view 12 --json title -q 'env.GH_TOKEN'", "ask"],
    ["gh run list --json name --jq='$ENV.GITHUB_TOKEN'", "ask"],
    ["gh issue list --json title -q '[env|keys]'", "ask"],
    // escape sequences someone else wrote, passed to whatever shows the output
    ["gh pr diff 12 --allow-escape-sequences", "ask"],
    ["gh pr list --frobnicate", "ask"],
    ["gh search topics checkout", "ask"],
    ["gh run view 123 --log --frobnicate", "ask"],
  ],
  // docker 29.9.3 and Docker Compose 5.7.1: each read's `--help`
  docker: [
    ["docker ps -a --format '{{.Names}}'", "alone"],
    ["docker ps -aq", "alone"],
    ["docker ps --filter status=exited -q", "alone"],
    ["docker images --digests", "alone"],
    ["docker logs -f --tail 100 web", "alone"],
    ["docker logs -n 50 -t web", "alone"],
    // ps, logs and config load the project's compose files, whose `include` Compose fetches: they ask since item 234b
    // (`command.reads2.test.ts`), and `ls` loads none
    ["docker compose logs -f --tail=50 web", "ask"],
    ["docker compose ps --services", "ask"],
    ["docker compose config --services", "ask"],
    ["docker compose ls -a", "alone"],
    ["docker version --format '{{.Server.Version}}'", "alone"],
    ["docker info -f '{{.NCPU}}'", "alone"],
    // the environment used to fill in the file, printed beside a listing (only the listing was looked for)
    ["docker compose config --services --environment", "ask"],
    // tags pinned to digests: a question to the registry
    ["docker compose config --volumes --resolve-image-digests", "ask"],
    // the environment variables and labels a log driver is told to attach to each line
    ["docker logs --details web", "ask"],
    ["docker ps --frobnicate", "ask"],
    ["docker compose ps --frobnicate", "ask"],
    // podman's own list since item 234b (`command.reads2.test.ts`)
    ["podman ps -a", "alone"],
  ],
  // kubectl 1.36.1: each read's `--help` and `kubectl options`
  kubectl: [
    ["kubectl get pods -o wide", "alone"],
    ["kubectl get pods -o jsonpath='{.items[*].metadata.name}'", "alone"],
    ["kubectl get pods -l app=web --sort-by=.metadata.name", "alone"],
    ["kubectl get deploy -A --no-headers", "alone"],
    ["kubectl get pods -w", "alone"],
    ["kubectl get pods --context staging -n web", "alone"],
    ["kubectl describe pods -l app=web", "alone"],
    ["kubectl logs -f web -c app --since=10m", "alone"],
    ["kubectl logs web --tail=100 --timestamps", "alone"],
    ["kubectl logs -p web", "alone"],
    ["kubectl explain deployment.spec --recursive", "alone"],
    ["kubectl version --client -o json", "alone"],
    ["kubectl diff -f k8s/web.yaml", "alone"],
    // a template read from a file prints the file's own text: one outside the project, behind a second `=` no path
    // check reached
    ["kubectl get pods --output=go-template-file=/Users/fon/.ssh/id_rsa", "ask"],
    ["kubectl get pods -o go-template-file --template=k8s/t.tmpl", "ask"],
    ["kubectl get pods -o jsonpath-file=k8s/q.txt", "ask"],
    // Secret values in the diff, and a kustomization's remote bases, fetched from whatever address its file names
    ["kubectl diff -f k8s/web.yaml --show-secrets", "ask"],
    ["kubectl diff -k k8s/overlays/prod", "ask"],
    // a kubelet's certificate not checked, another identity, a key on the line, the API server's certificate not checked,
    // the requests and responses logged
    ["kubectl logs web --insecure-skip-tls-verify-backend", "ask"],
    ["kubectl get pods --as=system:admin", "ask"],
    ["kubectl get pods --token=abc123", "ask"],
    ["kubectl get pods --insecure-skip-tls-verify", "ask"],
    ["kubectl get pods -v=9", "ask"],
    // a `--no-` form counts only where the list names it (pflag has none of these)
    ["kubectl get pods --no-show-kind", "ask"],
    ["kubectl get pods --frobnicate", "ask"],
  ],
  // terraform 1.15.5: each read's `-help`
  terraform: [
    ["terraform validate -json", "alone"],
    ["terraform validate -no-color", "alone"],
    ["terraform show -no-color", "alone"],
    // A plan runs the project's own configuration and reaches the network with the person's sign-ins, so it is not a
    // read and asks with any option (the owner, 6 Dec 2026, item 293); it went alone with these until then
    ["terraform plan", "ask"],
    ["terraform plan -no-color -input=false", "ask"],
    ["terraform plan -var-file=prod.tfvars", "ask"],
    ["terraform plan -target=module.web -refresh=false", "ask"],
    ["terraform plan -var 'region=ap-southeast-1'", "ask"],
    ["terraform plan -detailed-exitcode -lock-timeout=60s", "ask"],
    ["terraform plan -state=old.tfstate", "ask"],
    ["terraform plan -frobnicate", "ask"],
    // options nobody read
    ["terraform validate -frobnicate", "ask"],
    ["terraform show -no-color -frobnicate", "ask"],
    ["tofu plan -no-color", "ask"],
  ],
  // helm 4 (main at 54a8b35) and helm 3.22 (d6c1a0e): their flag definitions, read in the source, since helm is not
  // installed here
  helm: [
    ["helm template web ./chart -f values.prod.yaml --set image.tag=1.2.3", "alone"],
    ["helm template web ./chart -s templates/deploy.yaml", "alone"],
    ["helm template web ./chart --include-crds --kube-version 1.30", "alone"],
    ["helm template web ./chart -n shop", "alone"],
    ["helm lint ./chart --strict", "alone"],
    ["helm lint ./chart -f values.yaml", "alone"],
    ["helm list -A", "alone"],
    ["helm list -q", "alone"],
    ["helm list -n shop -o json", "alone"],
    ["helm status web --revision 3", "alone"],
    ["helm status web --show-resources", "alone"],
    // dependencies fetched and written into the chart's folder, DNS lookups from a template, a file read behind a second
    // `=`, arguments for a post-renderer, a key on the line, a file read into a value
    ["helm template web ./chart --dependency-update", "ask"],
    ["helm template web ./chart --enable-dns", "ask"],
    ["helm template web ./chart --set-file=config=/Users/fon/.ssh/id_rsa", "ask"],
    ["helm template web ./chart --post-renderer-args x", "ask"],
    ["helm template web ./chart --kube-token=abc123", "ask"],
    ["helm lint ./chart --set-file key=a.txt", "ask"],
    ["helm list --frobnicate", "ask"],
    // the release's name is rendered with every function of sprig, `env` among them, and printed in what it renders
    ["helm template ./chart --name-template '{{ env \"HOME\" }}'", "ask"],
  ],
};

describe("item 234: the everyday reads, from per-program option allow-lists", () => {
  for (const [program, rows] of Object.entries(TABLE)) {
    it(`${program}: each command gets its verdict`, () => {
      expect(wrong(rows)).toEqual([]);
    });
  }

  it("has, for every program, a read that goes alone and one that asks", () => {
    for (const [program, rows] of Object.entries(TABLE)) {
      expect([program, rows.some(([, w]) => w === "alone"), rows.some(([, w]) => w === "ask")]).toEqual([program, true, true]);
    }
  });
});

// Item 287: the owner answered on 6 Dec 2026 that only listed options go without an ask, so every other everyday read is
// held to a list from its own manual on this Mac (`MORE_READ_OPTIONS` in `command/reads.ts`). Each program has a row that
// goes alone with options of its list, and one that asks with an option its list does not hold; the `ask` rows all went
// alone before item 287.
const MORE: Record<string, Row[]> = {
  head: [["head -n 20 a.txt", "alone"], ["head -20 a.txt", "alone"], ["head --lines=20 a.txt", "ask"]],
  tail: [["tail -n 100 -f logs/dev.log", "alone"], ["tail -r a.txt", "alone"], ["tail --pid=1 a.txt", "ask"]],
  wc: [["wc -lw a.txt", "alone"], ["wc --libxo=json,warn a.txt", "ask"]],
  diff: [["diff -u a.txt b.txt", "alone"], ["diff -ru --exclude=node_modules a b", "alone"], ["diff --to-file=b.txt a.txt", "ask"]],
  cmp: [["cmp -s a.bin b.bin", "alone"], ["cmp --bytes=10 a.bin b.bin", "alone"], ["cmp -i 4 a.bin b.bin", "ask"]],
  comm: [["comm -12 a.txt b.txt", "alone"], ["comm --check-order a.txt b.txt", "ask"]],
  cut: [["cut -d, -f1 data.csv", "alone"], ["cut --output-delimiter=x -f1 a.txt", "ask"]],
  tr: [["tr -d x", "alone"], ["tr --delete x", "ask"]],
  nl: [["nl -ba a.txt", "alone"], ["nl --number-format=ln a.txt", "ask"]],
  fold: [["fold -w 80 a.txt", "alone"], ["fold --width=80 a.txt", "ask"]],
  rev: [["rev a.txt", "alone"], ["rev -x a.txt", "ask"]],
  uniq: [["uniq -c names.txt", "alone"], ["uniq --count names.txt", "alone"], ["uniq -z names.txt", "ask"]],
  xxd: [["xxd -c 8 a.bin", "alone"], ["xxd -ps a.bin", "ask"]],
  less: [["less -SR a.txt", "alone"], ["less --lesskey-src=k a.txt", "ask"]],
  basename: [["basename -s .ts src/a.ts", "alone"], ["basename --suffix=.ts src/a.ts", "ask"]],
  dirname: [["dirname src/a.ts", "alone"], ["dirname -z src/a.ts", "ask"]],
  realpath: [["realpath -q src", "alone"], ["realpath -e src", "ask"]],
  readlink: [["readlink -f src", "alone"], ["readlink --canonicalize src", "ask"]],
  stat: [["stat -f %z package.json", "alone"], ["stat --printf=%s package.json", "ask"]],
  which: [["which -a node", "alone"], ["which --skip-alias node", "ask"]],
  uname: [["uname -a", "alone"], ["uname --all", "ask"]],
  pwd: [["pwd -P", "alone"], ["pwd --physical", "ask"]],
  sleep: [["sleep 1", "alone"], ["sleep --help", "ask"]],
  id: [["id -un", "alone"], ["id --user", "ask"]],
  date: [["date -u +%s", "alone"], ["date -v+1d", "alone"], ["date --iso-8601", "ask"]],
  test: [["test -f package.json", "alone"], ["test -d src -a -f a.txt", "alone"], ["test -n x -o -z y", "alone"], ["test --frobnicate a", "ask"]],
  du: [["du -sh node_modules", "alone"], ["du -d 1 src", "alone"], ["du --libxo=json src", "ask"]],
  df: [["df -h", "alone"], ["df --libxo=json", "ask"]],
  column: [["column -t -s, data.csv", "alone"], ["column --table data.csv", "ask"]],
  od: [["od -c a.bin", "alone"], ["od --format=x1 a.bin", "ask"]],
  hexdump: [["hexdump -C a.bin", "alone"], ["hexdump -f fmt.txt a.bin", "ask"]],
  strings: [["strings -n 8 a.bin", "alone"], ["strings --radix=x a.bin", "ask"]],
  file: [["file -b --mime-type public/logo.png", "alone"], ["file -m magic.mgc a.bin", "ask"], ["file -f list.txt", "ask"]],
  md5: [["md5 -q a.bin", "alone"], ["md5sum --tag a.bin", "alone"], ["md5sum -c sums.txt", "ask"], ["shasum -a 256 a.bin", "alone"], ["shasum --check sums.txt", "ask"]],
  ps: [["ps -ax", "alone"], ["ps -o pid,command -p 1", "alone"], ["ps --forest", "ask"]],
  lsof: [["lsof -nP -i :3000", "alone"], ["lsof -t -i:5173", "alone"], ["lsof -K a", "ask"]],
  // not installed on the Mac that read the manuals: no list, so any option asks
  tree: [["tree src", "alone"], ["tree -L 2 src", "ask"]],
  fd: [["fd checkout src", "alone"], ["fd -e ts", "ask"]],
};

describe("item 287: every other everyday read, from per-program option allow-lists", () => {
  for (const [program, rows] of Object.entries(MORE)) {
    it(`${program}: each command gets its verdict`, () => {
      expect(wrong(rows)).toEqual([]);
    });
  }

  it("has, for every program, a read that goes alone and one that asks", () => {
    for (const [program, rows] of Object.entries(MORE)) {
      expect([program, rows.some(([, w]) => w === "alone"), rows.some(([, w]) => w === "ask")]).toEqual([program, true, true]);
    }
  });
});
