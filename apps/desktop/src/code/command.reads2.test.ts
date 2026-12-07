// Item 234b: the asking rules' remaining holes, second slice (`docs/decisions/234b-ask-holes-2.md`). Each row is a command
// and the verdict Kit's dial must give it at its lowest level, Asks every time: `alone` (a read that names nothing outside
// the project) or `ask`. The `ask` rows are the holes this slice closes, unless a comment says otherwise, and the `alone`
// rows are the plain reads beside them, which must not start to ask.
import { describe, expect, it } from "vitest";
import { kitDecide } from "@manut/member-grants";
import { readCommand, type Where } from "./command";
import { ON_THIS_MAC } from "./ask";

const root = "/Users/fon/baanmali-preorder";
const at: Where = { cwd: root, root, home: "/Users/fon", branch: "kit/promptpay-qr" };

type Want = "alone" | "ask";
type Row = [line: string, want: Want];

const verdict = (line: string, where: Where = at): Want => {
  const c = readCommand(line, where);
  return kitDecide({ action: c.action, outside: c.outside.length > 0 }, "asks_every_time", ON_THIS_MAC, 0).answer === "alone" ? "alone" : "ask";
};

/** Every row that does not get its verdict, so one run names them all. */
const wrong = (rows: Row[], where: Where = at) => rows.filter(([line, want]) => verdict(line, where) !== want).map(([line, want]) => `${line}: ${verdict(line, where)}, not ${want}`);

describe("a path behind a second = (part 8)", () => {
  it("is read by the path check", () => {
    expect(
      wrong([
        ["helm template web ./chart --set-file=config=/Users/fon/.ssh/id_rsa", "ask"],
        ["kubectl get pods --output=go-template-file=/Users/fon/.ssh/id_rsa", "ask"],
        ["make test FLAGS=--out=/Users/fon/.zshenv", "ask"],
        ["helm template web ./chart --set=a=b", "alone"],
        ["kubectl get pods -o=jsonpath='{.items[0].metadata.name}'", "alone"],
        ["git log --format=%h=%s -n 5", "alone"],
      ]),
    ).toEqual([]);
  });
});

describe("an address a project file names, fetched by a read (part 11)", () => {
  it("asks for a compose read that loads the project, a kustomization and a chart named by its repository", () => {
    expect(
      wrong([
        // Compose fetches an `include` from a git repository or an OCI registry by default, so a read that loads the
        // project's compose files reaches an address the project names
        ["docker compose ps", "ask"],
        ["docker compose ps -a --format json", "ask"],
        ["docker compose logs -f web", "ask"],
        ["docker compose config --services", "ask"],
        ["podman compose ps", "ask"],
        // `ls` lists the engine's projects and loads no file
        ["docker compose ls", "alone"],
        ["docker compose ls -a --format json", "alone"],
        // a kustomization's remote bases are fetched from any address its file names (asked since item 234)
        ["kubectl kustomize .", "ask"],
        ["kubectl get -k .", "ask"],
        ["kubectl diff -k overlays/prod", "ask"],
        ["kustomize build overlays/prod", "ask"],
        // a chart named by its repository is fetched from it; one written as a path, or a bare name, is read from here
        ["helm template web bitnami/nginx", "ask"],
        ["helm template bitnami/nginx --generate-name", "ask"],
        ["helm template web charts/web -f values.yaml", "ask"],
        ["helm template web oci://registry.example/charts/web", "ask"],
        ["helm template web ./charts/web -f values.yaml", "alone"],
        ["helm template web ./chart --set image.tag=1.2", "alone"],
        ["helm template web /Users/fon/baanmali-preorder/chart", "alone"],
        ["helm template web chart", "alone"],
        ["helm template ./chart --generate-name", "alone"],
        ["helm template web ./chart -n shop --kube-context dev", "alone"],
        ["helm lint ./chart --strict", "alone"],
      ]),
    ).toEqual([]);
  });
});

describe("gh's -w (part 12)", () => {
  it("is --web where gh says so, and --workflow in gh run list", () => {
    expect(
      wrong([
        // `gh run list -w` is `--workflow`: a filter, which asked before item 234b
        ["gh run list -w ci.yml", "alone"],
        ["gh run list -w ci.yml --branch main -L 5", "alone"],
        ["gh run list --workflow=ci.yml", "alone"],
        // `--web` still asks there, and `-w` is `--web` everywhere else
        ["gh run list -w ci.yml --web", "ask"],
        ["gh run list --we", "ask"],
        ["gh run view 123 -w", "ask"],
        ["gh pr view 12 -w", "ask"],
        ["gh pr list -w", "ask"],
        ["gh issue view 3 -w", "ask"],
        ["gh repo view -w", "ask"],
        ["gh release view v1.0.0 -w", "ask"],
        ["gh workflow view ci.yml -w", "ask"],
        ["gh search issues checkout -w", "ask"],
      ]),
    ).toEqual([]);
  });
});

describe("podman's and OpenTofu's options (part 13)", () => {
  it("takes the options each one's source gives its reads", () => {
    expect(
      wrong([
        // podman 6.2.1 (`cmd/podman` at 3471162e)
        ["podman ps -a", "alone"],
        ["podman ps -aq --no-trunc", "alone"],
        ["podman ps --all --pod --ns --format '{{.Names}} {{.Status}}'", "alone"],
        ["podman ps -n 3 --sort created --noheading", "alone"],
        ["podman ps -f status=running -w 2", "alone"],
        ["podman images --digests --history -n", "alone"],
        ["podman images -f dangling=true --format json --sort size", "alone"],
        ["podman logs -f --tail 50 -t web", "alone"],
        ["podman logs --since 10m --names --color web", "alone"],
        ["podman version -f '{{.Client.Version}}'", "alone"],
        ["podman info --format '{{.Host.Arch}}'", "alone"],
        // OpenTofu 1.13.11 (`internal/command/arguments` at 6658f545); its plan is not a read since item 293
        ["tofu validate -json -lint=all", "alone"],
        ["tofu validate -no-tests -test-directory=tests", "alone"],
        ["tofu show -no-color", "alone"],
        ["tofu show -plan=plan.out", "alone"],
      ]),
    ).toEqual([]);
  });

  it("asks for what they leave out, and any option nobody read", () => {
    expect(
      wrong([
        // podman's: a write to its own records, what a log driver attaches, its connection, and its compose, which has no list
        ["podman ps --sync", "ask"],
        ["podman logs --details web", "ask"],
        ["podman --connection prod ps", "ask"],
        ["podman ps --url ssh://root@203.0.113.9/run/podman/podman.sock", "ask"],
        ["podman ps --frobnicate", "ask"],
        ["podman images --frobnicate", "ask"],
        ["podman compose ls -a", "ask"],
        // `-n` is `--last` in ps alone: in logs it is `--names`, a flag, so a number after it is a container's name
        ["podman logs -n 50 web", "alone"],
        // OpenTofu's: sensitive values printed, a file written, addresses read from a file, the legacy state file
        ["tofu plan -show-sensitive", "ask"],
        ["tofu show -show-sensitive", "ask"],
        ["tofu plan -json-into=plan.json", "ask"],
        ["tofu plan -json", "ask"],
        ["tofu plan -target-file=targets.txt", "ask"],
        ["tofu plan -state=old.tfstate", "ask"],
        ["tofu plan -backup=old.tfstate", "ask"],
        ["tofu validate -json-into=v.json", "ask"],
        ["tofu plan -frobnicate", "ask"],
        // a plan with the options that went alone until item 293 (the owner, 6 Dec 2026): it runs the project's own
        // configuration and reaches the network, so it asks
        ["tofu plan -no-color -input=false", "ask"],
        ["tofu plan -var-file=prod.tfvars -concise", "ask"],
        ["tofu plan -target=module.web -exclude=module.db -refresh=false", "ask"],
        ["tofu plan --var 'region=ap-southeast-1'", "ask"],
        // and as before: a saved plan asks, and show's JSON prints every sensitive value
        ["tofu plan -out=plan.out", "ask"],
        ["tofu show -json", "ask"],
      ]),
    ).toEqual([]);
  });
});

describe("GNU's cat and ls on Linux (part 14)", () => {
  const linux: Where = { ...at, gnu: true };
  // each read from coreutils 9.12's own option tables (`src/cat.c` and `src/ls.c` at c0f8514d)
  const GNU: Row[] = [
    ["cat -A a.txt", "alone"],
    ["cat --number a.txt", "alone"],
    ["cat --show-all --squeeze-blank a.txt", "alone"],
    ["cat -vET a.txt", "alone"],
    ["cat -- -n", "alone"],
    ["ls --group-directories-first", "alone"],
    ["ls -Z src", "alone"],
    ["ls -lah --color=auto src", "alone"],
    ["ls --color src", "alone"],
    ["ls --hyperlink=always src", "alone"],
    ["ls -w 80 -I '*.log' src", "alone"],
    ["ls --sort=time --time-style=+%F -r src", "alone"],
    ["ls --format long src", "alone"],
    ["ls -T4 src", "alone"],
  ];

  it("takes the options GNU's coreutils give them", () => {
    expect(wrong(GNU, linux)).toEqual([]);
  });

  it("asks for any other, a shortened one too, and for one only the Mac's take", () => {
    expect(
      wrong(
        [
          ["cat -o out.txt a.txt", "ask"],
          ["ls --frobnicate src", "ask"],
          // GNU getopt takes an unambiguous start of a long option, which the list does not read
          ["cat --num a.txt", "ask"],
          ["ls --hyper=always src", "ask"],
          // macOS's own letters: GNU's cat has no `-l` and GNU's ls no `-O`, `-@` or `-e`
          ["cat -l a.txt", "ask"],
          ["ls -lO@e src", "ask"],
          // the path check reads them as before
          ["ls --color /Users/fon/.ssh", "ask"],
          ["cat -A ../other-shop/.env", "ask"],
        ],
        linux,
      ),
    ).toEqual([]);
  });

  it("reads the same lines with the Mac's own list on a Mac", () => {
    expect(
      wrong([
        ["cat -A a.txt", "ask"],
        ["cat --number a.txt", "ask"],
        ["cat -vET a.txt", "ask"],
        ["ls --group-directories-first", "ask"],
        ["ls -Z src", "ask"],
        ["ls --hyperlink=always src", "ask"],
        ["ls --sort=time --time-style=+%F -r src", "ask"],
        ["ls --format long src", "ask"],
        ["cat -l a.txt", "alone"],
        ["ls -lO@e src", "alone"],
        ["ls -lah --color=auto src", "alone"],
      ]),
    ).toEqual([]);
  });
});
