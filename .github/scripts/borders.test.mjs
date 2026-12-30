// Tests for the architectural border check (.github/scripts/borders.mjs, item 389), run by `node --test` (via root
// `pnpm test` and CI's Desktop tests job). Each of the four rules is verified with failing and passing fixtures, stale
// exceptions are verified to fail, malformed exception files fail closed, and the live repository is checked to pass
// well under 10 seconds.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ALLOWED_MODEL_API_FILES,
  ALLOWED_SHOP_JOB_REGISTER_FILES,
  DEFAULT_EXCEPTIONS_PATH,
  DEFAULT_ROOT,
  checkBorders,
  extractImportSpecifiers,
  findModelApiHosts,
  formatReport,
  isTestOrFixture,
  loadExceptions,
  stripComments,
  validateExceptions,
} from "./borders.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const scriptPath = join(here, "borders.mjs");

const EMPTY_EXCEPTIONS = {
  "package-app-import-test": [],
  "line-module-import": [],
  "shop-job-kind": [],
};

/** Creates a temporary synthetic repository with `files`, runs `fn(dir)`, and cleans up afterwards. */
function withFixture(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), "borders-test-"));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const abs = join(dir, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, content, "utf8");
    }
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("borders helpers", () => {
  it("strips comments across JS/TS, Rust, Swift, Python and YAML without quote or regex desync", () => {
    const js = [
      "// api.openai.com in a line comment",
      "/* daily_summary in a block comment */",
      'const u = "https://api.openai.com/v1/chat/completions";',
      "const re = /https?:\\/\\/example\\.com/;",
      "if (ok) /\\/\\*/.test(s);",
      'const afterRegex = "https://api.anthropic.com/v1/messages";',
      "const tpl = `url // not comment ${/* block */ 1}`;",
    ].join("\n");
    const strippedJs = stripComments(js, ".ts");
    assert.doesNotMatch(strippedJs, /line comment|daily_summary|block comment/);
    assert.deepEqual(findModelApiHosts(strippedJs), ["api.anthropic.com", "api.openai.com"]);
    assert.match(strippedJs, /^const u = "[^"]+\/v1\/chat\/completions";$/m);
    assert.match(strippedJs, /^const afterRegex = "[^"]+\/v1\/messages";$/m);
    assert.match(strippedJs, /not comment/);

    const rs = [
      "// api.openai.com in rust comment",
      "/* outer /* nested api.anthropic.com */ still comment */",
      'let lifetime: &\'static str = "https://api.anthropic.com/v1/messages";',
      "let q = '\"'; let slash = '/'; let bq = b'\"';",
      'let afterChar = "https://api.deepseek.com/v1"; /* ok */',
      'let raw = r#"https://api.openai.com/v1/models"#;',
    ].join("\n");
    const strippedRs = stripComments(rs, ".rs");
    assert.doesNotMatch(strippedRs, /rust comment|nested/);
    assert.deepEqual(findModelApiHosts(strippedRs), ["api.anthropic.com", "api.deepseek.com", "api.openai.com"]);

    const swift = [
      'let raw = #"/*"#',
      'let host = "https://api.openai.com/v1/models"',
      'let multi = #"""/* keep https://api.anthropic.com/v1 */"""#',
      "/* strip https://api.deepseek.com/v1 */",
    ].join("\n");
    const strippedSwift = stripComments(swift, ".swift");
    assert.deepEqual(findModelApiHosts(strippedSwift), ["api.anthropic.com", "api.openai.com"]);

    const py = 'doc = """# https://api.openai.com/v1"""\n# strip api.anthropic.com\n';
    const strippedPy = stripComments(py, ".py");
    assert.deepEqual(findModelApiHosts(strippedPy), ["api.openai.com"]);

    const yaml = "note: don't touch this\nhost: api.openai.com # strip api.anthropic.com\n";
    const strippedYaml = stripComments(yaml, ".yaml");
    assert.deepEqual(findModelApiHosts(strippedYaml), ["api.openai.com"]);
  });

  it("extracts static, side-effect, re-export, dynamic import/require (incl. backticks & options), URL, and glob specifiers", () => {
    const code = [
      'import { a } from "./connectors/line";',
      'import type { B } from "../owner-line-rules";',
      'import "../../../apps/desktop/src/theme/tokens.css?raw";',
      'export { x } from "@manut/desktop/src/foo";',
      'const m = await import("./owner-line-store");',
      'const r = require("../../../apps/api/src/index");',
      "const bt = await import(`./connectors/line/signing`);",
      "const br = require(`../../../apps/web/src/index`);",
      'const opts = await import("./owner-line/helper", { with: { type: "json" } });',
      'const url = new URL("./connectors/line", import.meta.url);',
      'const globs = import.meta.glob(["./owner-line-messages", "../../../apps/desktop/src/app/App.tsx"]);',
    ].join("\n");
    assert.deepEqual(extractImportSpecifiers(code), [
      "./connectors/line",
      "../owner-line-rules",
      "../../../apps/desktop/src/theme/tokens.css?raw",
      "@manut/desktop/src/foo",
      "./owner-line-store",
      "../../../apps/api/src/index",
      "./connectors/line/signing",
      "../../../apps/web/src/index",
      "./owner-line/helper",
      "./connectors/line",
      "./owner-line-messages",
      "../../../apps/desktop/src/app/App.tsx",
    ]);
  });

  it("distinguishes tests and fixtures from shipped code (restricting _test(s) to .rs and keeping runtime/mock & src/ shipped)", () => {
    assert.equal(isTestOrFixture("apps/api/test/model-gateway.test.ts"), true);
    assert.equal(isTestOrFixture("apps/desktop/src/runtime/ownKey.test.ts"), true);
    assert.equal(isTestOrFixture("apps/desktop/src/lib/__fixtures__/big-run.json"), true);
    assert.equal(isTestOrFixture("apps/desktop/e2e/buddy-ai.spec.ts"), true);
    assert.equal(isTestOrFixture("apps/desktop/src-tauri/src/remote_pairing/tests.rs"), true);
    assert.equal(isTestOrFixture("apps/desktop/src-tauri/src/own_key/tier_tests.rs"), true);
    assert.equal(isTestOrFixture("apps/desktop/src-tauri/src/remote_sim_acts/tests/views.rs"), true);
    assert.equal(isTestOrFixture("apps/phone/src-tauri/api/core/Tests/ApiCoreTests/ApiClientTests.swift"), true);
    assert.equal(isTestOrFixture("packages/faces/test/draw.test.ts"), true);
    // Shipped files that happen to contain _test(s), fixtures/, or test/ under src/ must NEVER be skipped.
    assert.equal(isTestOrFixture("apps/api/src/ab_test.ts"), false);
    assert.equal(isTestOrFixture("packages/foo/src/helper_tests.ts"), false);
    assert.equal(isTestOrFixture("packages/foo/src/fixtures/prod.ts"), false);
    assert.equal(isTestOrFixture("apps/api/src/ab/test/router.ts"), false);
    assert.equal(isTestOrFixture("apps/desktop/src/runtime/mock/seed.ts"), false);
    assert.equal(isTestOrFixture("apps/api/src/model-provider.ts"), false);
    assert.equal(isTestOrFixture("packages/format/src/index.ts"), false);
  });
});

describe("rule 1: model-api-host", () => {
  it("allows model provider API addresses only in model-provider.ts and catalog.json, and ignores tests/fixtures", () => {
    withFixture(
      {
        "apps/api/src/model-provider.ts": 'export const U = "https://api.anthropic.com/v1/messages";\n',
        "packages/model-catalog/src/catalog.json": '{"providers":[{"host":"api.openai.com"}]}\n',
        "apps/api/test/model.test.ts": 'const U = "https://api.openai.com/v1/chat/completions";\n',
        "apps/desktop/src-tauri/src/own_key/tier_tests.rs": 'const U: &str = "https://api.openai.com/v1/models";\n',
        "apps/desktop/src/lib/__fixtures__/sample.json": '{"url":"https://api.anthropic.com/v1/messages"}\n',
        "apps/desktop/src/runtime/ownKey.ts": 'export const P = "https://platform.openai.com/api-keys";\n',
      },
      (dir) => {
        const res = checkBorders(dir, EMPTY_EXCEPTIONS);
        assert.equal(res.ok, true, formatReport(res));
      },
    );
  });

  it("fails when another shipped file names a model provider API address, naming file, rule and remedy", () => {
    withFixture(
      {
        "apps/api/src/rogue.ts": 'export const url = "https://api.openai.com/v1/chat/completions";\n',
        "apps/desktop/src/other.ts": 'fetch("https://generativelanguage.googleapis.com/v1beta/models");\n',
        "apps/desktop/src-tauri/src/rogue.rs": 'const U: &str = "https://openrouter.ai/api/v1/chat/completions";\n',
      },
      (dir) => {
        const res = checkBorders(dir, EMPTY_EXCEPTIONS);
        assert.equal(res.ok, false);
        assert.equal(res.violations.length, 3);
        assert.deepEqual(
          res.violations.map((v) => [v.file, v.rule]),
          [
            ["apps/api/src/rogue.ts", "model-api-host"],
            ["apps/desktop/src-tauri/src/rogue.rs", "model-api-host"],
            ["apps/desktop/src/other.ts", "model-api-host"],
          ],
        );
        const text = formatReport(res);
        assert.match(text, /\[model-api-host\] apps\/api\/src\/rogue\.ts/);
        assert.match(text, /Instead: Route model calls through apps\/api\/src\/model-provider\.ts/);
      },
    );
  });
});

describe("rule 2: package-app-import", () => {
  it("fails whenever shipped package code (including _tests.ts or src/fixtures/) or package.json imports an app, with zero exceptions", () => {
    withFixture(
      {
        "packages/foo/src/a.ts": 'import { x } from "../../../apps/desktop/src/runtime/ownKey";\n',
        "packages/foo/src/b.ts": 'export { y } from "@manut/api/src/index";\n',
        "packages/foo/src/helper_tests.ts": 'import { z } from "/apps/api/src/index";\n',
        "packages/foo/src/fixtures/prod.ts": 'const m = await import(`../../../../apps/web/src/index`);\n',
        "packages/foo/package.json": JSON.stringify({
          name: "@manut/foo",
          dependencies: { "@manut/web": "workspace:*", "alias-app": "file:../../apps/desktop" },
        }),
      },
      (dir) => {
        const res = checkBorders(dir, EMPTY_EXCEPTIONS);
        assert.equal(res.ok, false);
        assert.deepEqual(
          res.violations.map((v) => [v.file, v.rule]),
          [
            ["packages/foo/package.json", "package-app-import"],
            ["packages/foo/src/a.ts", "package-app-import"],
            ["packages/foo/src/b.ts", "package-app-import"],
            ["packages/foo/src/fixtures/prod.ts", "package-app-import"],
            ["packages/foo/src/helper_tests.ts", "package-app-import"],
          ],
        );
        assert.match(formatReport(res), /Instead: Move the shared code into a package under packages\//);
      },
    );
  });

  it("allows listed package test exceptions and fails unlisted package tests importing an app", () => {
    withFixture(
      {
        "packages/faces/test/draw.test.ts": 'import mark from "../../../apps/desktop/src/assets/manut-mark.svg?raw";\n',
        "packages/format/test/new.test.ts": 'import { x } from "../../../apps/api/src/index";\n',
      },
      (dir) => {
        const res = checkBorders(dir, {
          ...EMPTY_EXCEPTIONS,
          "package-app-import-test": ["packages/faces/test/draw.test.ts"],
        });
        assert.equal(res.ok, false);
        assert.equal(res.stale.length, 0);
        assert.deepEqual(
          res.violations.map((v) => [v.file, v.rule]),
          [["packages/format/test/new.test.ts", "package-app-import-test"]],
        );
      },
    );
  });
});

describe("rule 3: line-module-import", () => {
  it("fails when an unlisted shipped file imports connectors/line or owner-line*, while allowing connectors/linear and tests", () => {
    withFixture(
      {
        "apps/api/src/index.ts": 'import { linear } from "./connectors/linear";\nimport { run } from "./owner-line";\n',
        "apps/api/src/other.ts": 'import { push } from "./connectors/line";\n',
        "apps/api/src/connectors/sibling.ts": 'import { push } from "./line";\n',
        "apps/web/src/leak.ts": 'import { x } from "../../api/src/owner-line-rules";\n',
        "apps/api/test/line.test.ts": 'import { push } from "../src/connectors/line";\n',
      },
      (dir) => {
        const res = checkBorders(dir, {
          ...EMPTY_EXCEPTIONS,
          "line-module-import": ["apps/api/src/index.ts"],
        });
        assert.equal(res.ok, false);
        assert.equal(res.stale.length, 0);
        assert.deepEqual(
          res.violations.map((v) => [v.file, v.rule]),
          [
            ["apps/api/src/connectors/sibling.ts", "line-module-import"],
            ["apps/api/src/other.ts", "line-module-import"],
            ["apps/web/src/leak.ts", "line-module-import"],
          ],
        );
        // connectors/linear alone does not match LINE.
        const linearOnly = checkBorders(
          dir,
          {
            ...EMPTY_EXCEPTIONS,
            "line-module-import": ["apps/api/src/index.ts", "apps/api/src/connectors/sibling.ts", "apps/api/src/other.ts", "apps/web/src/leak.ts"],
          },
        );
        assert.equal(linearOnly.ok, true, formatReport(linearOnly));
      },
    );
  });

  it("does not flag connectors/linear as a LINE module, but flags nested connectors/line/* and owner-line/* subpaths", () => {
    withFixture(
      {
        "apps/api/src/linear-only.ts": 'import { issue } from "./connectors/linear";\nimport { sub } from "./connectors/linear/client";\n',
        "apps/api/src/line-subpath.ts": 'import { helper } from "./connectors/line/signing";\n',
        "apps/api/src/owner-line-subpath.ts": 'const mod = await import("./owner-line/helper", { with: { type: "json" } });\n',
      },
      (dir) => {
        const res = checkBorders(dir, EMPTY_EXCEPTIONS);
        assert.equal(res.ok, false);
        assert.deepEqual(
          res.violations.map((v) => [v.file, v.rule]),
          [
            ["apps/api/src/line-subpath.ts", "line-module-import"],
            ["apps/api/src/owner-line-subpath.ts", "line-module-import"],
          ],
        );
      },
    );
  });
});

describe("rule 4: shop-job-kind", () => {
  it("allows the canonical shop-jobs register and checks daily_summary, books_sheet and price_sheet in other shipped code", () => {
    withFixture(
      {
        "packages/shop-jobs/src/register.ts": 'export const kinds = ["daily_summary", "books_sheet", "price_sheet"];\n',
        "apps/api/src/ordinary.ts": 'export const kinds = ["reply", "post", "page"];\n// mentions price_sheet in a comment\n',
        "apps/api/test/jobs.test.ts": 'export const k = "price_sheet";\n',
        "apps/api/src/new-job.ts": 'export const k = "price_sheet";\n',
        "packages/agent-prompts/src/index.ts": 'export const labels = { daily_summary: "Daily", books_sheet: "Books" };\n',
      },
      (dir) => {
        const res = checkBorders(dir, EMPTY_EXCEPTIONS);
        assert.equal(res.ok, false);
        assert.deepEqual(
          res.violations.map((v) => [v.file, v.rule]),
          [
            ["apps/api/src/new-job.ts", "shop-job-kind"],
            ["packages/agent-prompts/src/index.ts", "shop-job-kind"],
          ],
        );
        assert.match(formatReport(res), /Instead: Read shop job metadata from packages\/shop-jobs\/src\/register\.ts/);
      },
    );
  });
});

describe("stale exceptions and fail-closed validation", () => {
  it("fails when any listed exception no longer breaks its rule or no longer exists", () => {
    withFixture(
      {
        "packages/faces/test/draw.test.ts": 'export const clean = 1;\n',
        "apps/api/src/index.ts": 'export const clean = 2;\n',
        "apps/api/src/workers.ts": 'export const clean = 3;\n',
      },
      (dir) => {
        const res = checkBorders(dir, {
          "package-app-import-test": ["packages/faces/test/draw.test.ts"],
          "line-module-import": ["apps/api/src/index.ts", "apps/api/src/gone.ts"],
          "shop-job-kind": ["apps/api/src/workers.ts"],
        });
        assert.equal(res.ok, false);
        assert.equal(res.violations.length, 0);
        assert.deepEqual(
          res.stale.map((s) => [s.file, s.rule]),
          [
            ["packages/faces/test/draw.test.ts", "package-app-import-test"],
            ["apps/api/src/index.ts", "line-module-import"],
            ["apps/api/src/gone.ts", "line-module-import"],
            ["apps/api/src/workers.ts", "shop-job-kind"],
          ],
        );
        assert.match(formatReport(res), /Remove "apps\/api\/src\/workers\.ts" from "shop-job-kind"/);
      },
    );
  });

  it("refuses unknown or non-exemptible rule keys, duplicate paths, traversal paths, empty trees and symlinks", () => {
    assert.throws(() => validateExceptions({ ...EMPTY_EXCEPTIONS, "model-api-host": ["apps/api/src/x.ts"] }), /non-exemptible/);
    assert.throws(() => validateExceptions({ ...EMPTY_EXCEPTIONS, "package-app-import": ["packages/a/src/x.ts"] }), /non-exemptible/);
    assert.throws(() => validateExceptions({ ...EMPTY_EXCEPTIONS, "shop-job-kind": ["apps/api/src/a.ts", "apps/api/src/a.ts"] }), /duplicate/);
    assert.throws(() => validateExceptions({ ...EMPTY_EXCEPTIONS, "shop-job-kind": ["../escape.ts"] }), /normalized relative/);
    assert.throws(() => validateExceptions({ ...EMPTY_EXCEPTIONS, "shop-job-kind": ["/abs/path.ts"] }), /normalized relative/);

    withFixture({ "docs/only.md": "hello\n" }, (dir) => {
      assert.throws(() => checkBorders(dir, EMPTY_EXCEPTIONS), /no files found/);
    });

    withFixture({ "apps/api/src/a.ts": "export const x = 1;\n" }, (dir) => {
      symlinkSync(join(dir, "apps/api/src/a.ts"), join(dir, "apps/api/src/link.ts"));
      assert.throws(() => checkBorders(dir, EMPTY_EXCEPTIONS), /symlink/);
    });

    withFixture({ "real-exc.json": JSON.stringify(EMPTY_EXCEPTIONS) }, (dir) => {
      const link = join(dir, "link-exc.json");
      symlinkSync(join(dir, "real-exc.json"), link);
      assert.throws(() => loadExceptions(link), /symlink/);
    });
  });
});

describe("this repository (alpha)", () => {
  it("keeps fixed model API homes and the shop-jobs register live so the patterns stay grounded", () => {
    for (const file of ALLOWED_MODEL_API_FILES) {
      const text = readFileSync(join(DEFAULT_ROOT, file), "utf8");
      const hosts = new Set(findModelApiHosts(text));
      assert.ok(hosts.has("api.anthropic.com") || hosts.has("api.openai.com"), `${file} must still match the model API host pattern`);
    }
    for (const file of ALLOWED_SHOP_JOB_REGISTER_FILES) {
      const text = readFileSync(join(DEFAULT_ROOT, file), "utf8");
      assert.match(text, /\b(?:daily_summary|books_sheet|price_sheet)\b/, `${file} must still match the shop job kind pattern`);
    }
  });

  it("passes with zero violations and zero stale exceptions in under 10 seconds", () => {
    const exceptions = loadExceptions(DEFAULT_EXCEPTIONS_PATH);
    const result = checkBorders(DEFAULT_ROOT, exceptions);
    assert.equal(result.ok, true, formatReport(result));
    assert.equal(result.violations.length, 0);
    assert.equal(result.stale.length, 0);
    assert.ok(result.checkedFiles > 100, `expected >100 scanned files, got ${result.checkedFiles}`);
    assert.ok(result.elapsedMs < 10_000, `border check took ${result.elapsedMs} ms, over the 10 s budget`);
  });

  it("runs cleanly via CLI and exits 0 on this repository", () => {
    const run = spawnSync(process.execPath, [scriptPath], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    assert.match(run.stdout, /^borders: ok \(\d+ files scanned in \d+ ms\)/);
  });
});
