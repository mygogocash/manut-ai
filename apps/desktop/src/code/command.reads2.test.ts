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
