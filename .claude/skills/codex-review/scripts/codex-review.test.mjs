// Tests for codex-review.sh and render-brief.sh against a stand-in codex that records its arguments and brief.
// Run alone: node --test <this file>
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, symlinkSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const templates = join(here, "..", "templates");
const scratch = mkdtempSync(join(tmpdir(), "codex-review-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const sh = (file, body) => { writeFileSync(file, `#!/bin/bash\n${body}\n`); chmodSync(file, 0o755); };

function world(name, { exit = 0 } = {}) {
  const home = join(scratch, name), state = join(home, "state"), wt = join(home, "wt"), codexHome = join(home, "codex-home");
  for (const d of [state, wt, codexHome]) mkdirSync(d, { recursive: true });
  chmodSync(state, 0o700);
  // The stand-in writes its report to the -o file, as codex does, and records the arguments, the brief and CODEX_HOME.
  sh(join(home, "codex"), `printf '%s\\n' "$@" > "${home}/args"; cat > "${home}/stdin"; echo "$CODEX_HOME" > "${home}/home"
while [ $# -gt 0 ]; do [ "$1" = "-o" ] && echo "the report" > "$2"; shift; done; exit ${exit}`);
  const brief = join(home, "brief.md"); writeFileSync(brief, "Review the diff against @BASE@.\n");
  const env = { ...process.env, LEAD_STATE: state, CODEX: join(home, "codex"), CODEX_HOME: codexHome };
  const review = (...args) => { const o = spawnSync("bash", [join(here, "codex-review.sh"), ...args], { env, encoding: "utf8" }); return { status: o.status, out: o.stdout + o.stderr }; };
  return { home, state, wt, brief, codexHome, review, env };
}

describe("codex-review.sh", () => {
  it("runs read-only on the default model with the base filled in, and leaves the report", () => {
    const w = world("ok");
    const r = w.review(w.wt, w.brief, "words-71", "origin/feat/x");
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /codex-review words-71 exit 0 -> .*words-71\.md/);
    assert.equal(readFileSync(join(w.state, "codex", "words-71.md"), "utf8"), "the report\n");
    const args = readFileSync(join(w.home, "args"), "utf8").split("\n");
    assert.deepEqual(args.slice(0, 2), ["exec", "--ignore-user-config"]);
    assert.equal(args[args.indexOf("-s") + 1], "read-only");
    assert.equal(args[args.indexOf("-C") + 1], w.wt);
    assert.equal(args.includes("-m"), false, "no model is named: a ChatGPT account refuses gpt-6.1-sol");
    assert.equal(args.some((a) => /workspace-write|danger/.test(a)), false);
    assert.equal(readFileSync(join(w.home, "stdin"), "utf8"), "Review the diff against origin/feat/x.\n");
    assert.equal(readFileSync(join(w.home, "home"), "utf8").trim(), w.codexHome);
  });

  it("uses origin/alpha when no base is given", () => {
    const w = world("default-base");
    assert.equal(w.review(w.wt, w.brief, "r").status, 0);
    assert.match(readFileSync(join(w.home, "stdin"), "utf8"), /against origin\/alpha/);
  });

  it("refuses a missing brief, worktree or sign-in, starting nothing", () => {
    const w = world("refuse");
    let r = w.review(w.wt, join(w.home, "nope.md"), "r");
    assert.equal(r.status, 2); assert.match(r.out, /no brief at/);
    r = w.review(join(w.home, "no-wt"), w.brief, "r");
    assert.equal(r.status, 2); assert.match(r.out, /no worktree at/);
    rmSync(w.codexHome, { recursive: true });
    r = w.review(w.wt, w.brief, "r");
    assert.equal(r.status, 2); assert.match(r.out, /no Codex sign-in/);
    assert.equal(existsSync(join(w.home, "args")), false);
  });

  it("refuses a brief with a word left unrendered, and a name that is a path", () => {
    const w = world("unrendered");
    writeFileSync(w.brief, "Skip @SKIP_ROWS@ and review @BASE@.\n");
    const r = w.review(w.wt, w.brief, "r");
    assert.equal(r.status, 2); assert.match(r.out, /@SKIP_ROWS@/);
    assert.equal(w.review(w.wt, w.brief, "../r").status, 2);
    assert.equal(existsSync(join(w.home, "args")), false);
  });

  it("refuses a report folder that is a symlink, writing through nothing", () => {
    const w = world("symlink");
    const elsewhere = join(w.home, "elsewhere"); mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(w.state, "codex"));
    const r = w.review(w.wt, w.brief, "r");
    assert.equal(r.status, 1); assert.match(r.out, /not this user's own, mode 700/);
    assert.equal(existsSync(join(w.home, "args")), false);
    assert.deepEqual(readdirSync(elsewhere), []);
  });

  it("passes on Codex's own exit status", () => {
    const w = world("fails", { exit: 7 });
    const r = w.review(w.wt, w.brief, "r");
    assert.equal(r.status, 7);
    assert.match(r.out, /exit 7/);
  });
});

describe("render-brief.sh", () => {
  const render = (tpl, ...args) => {
    const o = spawnSync("bash", [join(here, "render-brief.sh"), tpl, ...args], { env: { ...process.env, LEAD_STATE: "/state" }, encoding: "utf8" });
    return { status: o.status, out: o.stdout, err: o.stderr };
  };
  it("fills the apply template, including @STATE@, and keeps @coderabbitai", () => {
    const r = render(join(templates, "words-apply.md"), "PR=512", "ITEM=346a", "WT=/w t", "BRANCH=feat/v", "BASE=origin/alpha");
    assert.equal(r.status, 0, r.err);
    assert.match(r.out, /pull request #512 \(item 346a\)/);
    assert.match(r.out, /`\/state\/codex\/words-346a\.md`/);
    assert.match(r.out, /@coderabbitai review/);
  });
  it("lets a STATE given win over $LEAD_STATE", () => {
    const r = render(join(templates, "words-apply.md"), "PR=512", "ITEM=346a", "WT=/w", "BRANCH=feat/v", "BASE=origin/alpha", "STATE=/custom-state");
    assert.equal(r.status, 0, r.err);
    assert.match(r.out, /`\/custom-state\/codex\/words-346a\.md`/);
    assert.doesNotMatch(r.out, /`\/state\/codex/);
  });
  it("refuses words left unfilled", () => {
    const r = render(join(templates, "audit-plan.md"));
    assert.equal(r.status, 1);
    assert.match(r.err, /@SKIP_ROWS@/);
  });
  it("stops with a nonzero status when a value breaks sed, instead of printing a blank brief", () => {
    const r = render(join(templates, "build-from-audit.md"), "ITEM=9", "WT=/w", "BRANCH=feat/g", "AUDIT=audit-plan", "GAP=two\nlines");
    assert.notEqual(r.status, 0);
    assert.equal(r.out, "");
    assert.match(r.err, /sed failed/);
  });
  it("renders the audit and the build-from-audit briefs", () => {
    assert.equal(render(join(templates, "audit-plan.md"), "SKIP_ROWS=rows with open pull requests").status, 0);
    const r = render(join(templates, "build-from-audit.md"), "ITEM=9", "WT=/w", "BRANCH=feat/g", "AUDIT=audit-plan", "GAP=thing & more");
    assert.equal(r.status, 0, r.err);
    assert.match(r.out, /\*\*Confirm the gap first\.\*\*/);
    assert.match(r.out, /thing & more/);
  });
  it("has the words brief's base for codex-review to fill", () => {
    assert.match(readFileSync(join(templates, "words-brief.md"), "utf8"), /git diff @BASE@\.\.\.HEAD/);
  });
});
