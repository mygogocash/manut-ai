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
