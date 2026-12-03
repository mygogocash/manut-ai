// Tests for check-dev-deploys.mjs, run by `node --test` (the root `pnpm test` does). They run the script as the Deploy
// dev workflow does, from apps/api with Wrangler from there, on the repository's own configs and on small configs
// written here, and read what it prints.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { turnOnBlocks, withTurnOn } from "../../apps/api/scripts/turn-on-lines.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, "check-dev-deploys.mjs");
const api = join(here, "..", "..", "apps", "api");
const root = mkdtempSync(join(tmpdir(), "dev-deploys-"));
after(() => rmSync(root, { recursive: true, force: true }));

/** What the script does for these configs, run from apps/api. */
function check(...configs) {
  const run = spawnSync(process.execPath, [script, ...configs], { cwd: api, encoding: "utf8" });
  return { status: run.status, out: run.stdout };
}

/** A config file holding `value`, in its own directory. */
function config(name, value) {
  const path = join(root, `${name}.jsonc`);
  writeFileSync(path, JSON.stringify(value));
  return path;
}

const BASE = { name: "manut-api", compatibility_date: "2026-09-16", env: { dev: { name: "manut-api-dev" } } };

describe("the dev deploy check", () => {
  it("passes the repository's own configs", () => {
    const run = check("wrangler.web.jsonc", "wrangler.jsonc");
    assert.equal(run.status, 0, run.out);
    assert.match(run.out, /wrangler\.web\.jsonc with --env dev deploys manut-web-dev/);
    assert.match(run.out, /wrangler\.jsonc with --env dev deploys manut-api-dev/);
  });

  it("refuses a config whose dev environment is not a dev Worker", () => {
    const run = check(config("prod-named", { ...BASE, env: { dev: { name: "manut-api-prod" } } }));
    assert.equal(run.status, 1);
    assert.match(run.out, /::error::.*would deploy "manut-api-prod", which is not a dev Worker.*Nothing was deployed\./);
  });

  for (const name of ["TEST_JWKS_JSON", "TEST_EMAIL_OUTBOX", "TEST_ANYTHING"]) {
    it(`refuses ${name} in the dev environment's vars and at the top level`, () => {
      const inDev = config(`dev-${name}`, { ...BASE, env: { dev: { name: "manut-api-dev", vars: { [name]: "on" } } } });
      const atTop = config(`top-${name}`, { ...BASE, vars: { [name]: "on" } });
      for (const [path, where] of [[inDev, "its dev environment"], [atTop, "its top level"]]) {
        const run = check(path);
        assert.equal(run.status, 1, run.out);
        const refusal = `::error::.* sets ${name} for ${where}: a TEST_ var belongs in wrangler\\.test\\.json only\\.`;
        assert.match(run.out, new RegExp(`${refusal} Nothing was deployed\\.`));
        assert.doesNotMatch(run.out, /deploys manut-api-dev/);
      }
    });
  }

  it("checks every config before anything deploys, so a bad second config stops the first", () => {
    const run = check(config("clean", BASE), config("outbox", { ...BASE, vars: { TEST_EMAIL_OUTBOX: "on" } }));
    assert.equal(run.status, 1);
    assert.match(run.out, /clean\.jsonc with --env dev deploys manut-api-dev/);
    assert.match(run.out, /::error::.*outbox\.jsonc sets TEST_EMAIL_OUTBOX/);
  });

  for (const env of ["staging", "prod", "production"]) {
    it(`refuses a TEST_ var in the ${env} environment, which this workflow never deploys`, () => {
      const run = check(config(`${env}-test-var`, { ...BASE, env: { ...BASE.env,
        [env]: { name: `manut-api-${env}`, vars: { TEST_JWKS_JSON: "{}" } } } }));
      assert.equal(run.status, 1, run.out);
      assert.match(run.out, new RegExp(`::error::.* sets TEST_JWKS_JSON for its ${env} environment: ` +
        "a TEST_ var belongs in wrangler\\.test\\.json only\\. Nothing was deployed\\."));
      assert.doesNotMatch(run.out, /deploys manut-api-dev/);
    });
  }

  it("refuses a public origin under .test in any block, where the API would honour the test-only settings", () => {
    const blocks = {
      top: { ...BASE, vars: { PUBLIC_API_ORIGIN: "https://api.manut.test" } },
      dev: { ...BASE, env: { dev: { name: "manut-api-dev", vars: { PUBLIC_API_ORIGIN: "https://dev.manut.test" } } } },
      prod: { ...BASE, env: { ...BASE.env,
        prod: { name: "manut-api-prod", vars: { PUBLIC_API_ORIGIN: "https://manut.test" } } } },
    };
    for (const [where, value] of Object.entries(blocks)) {
      const run = check(config(`origin-${where}`, value));
      assert.equal(run.status, 1, run.out);
      assert.match(run.out,
        /::error::.* sets PUBLIC_API_ORIGIN to https:\/\/[a-z.]+\.test for its .*: an origin under \.test is a test Worker's/);
    }
    // A real origin, and one that only looks like a test one, are deployed as before.
    for (const origin of ["https://dev.manut.xyz", "https://manut.test.example", "http://api.manut.test"]) {
      const run = check(config(`origin-ok-${origin.replace(/\W/g, "-")}`, { ...BASE,
        env: { dev: { name: "manut-api-dev", vars: { PUBLIC_API_ORIGIN: origin } } } }));
      assert.equal(run.status, 0, run.out);
    }
  });

  it("knows a test Worker's origin by the API's own pattern", () => {
    // The script cannot import the API's TypeScript, so it keeps its own copy of the pattern; this keeps the two the same.
    const pattern = (file) => /TEST_ORIGIN = (\/.+\/);/.exec(readFileSync(file, "utf8"))?.[1];
    const api = pattern(join(here, "..", "..", "apps", "api", "src", "test-origin.ts"));
    assert.ok(api);
    assert.equal(pattern(script), api);
  });

  it("passes a config whose staging and production blocks set no test-only var, as the repository's own do", () => {
    const run = check(config("with-staging", { ...BASE, env: { ...BASE.env, staging: { name: "manut-api-staging" },
      prod: { name: "manut-api-prod", vars: { PUBLIC_API_ORIGIN: "https://manut.example" } } } }));
    assert.equal(run.status, 0, run.out);
  });

  it("passes the API config with the dev lines docs/turning-on.md gives for Cohort A, as Wrangler reads them", () => {
    // The page's own lines (apps/api/scripts/turn-on-lines.mjs reads them), added to the repository's config with nothing
    // else: turning sign-in and models on in dev is these lines and a deploy, so the deploy check must take them.
    const blocks = turnOnBlocks(join(here, "..", "..", "docs", "turning-on.md"));
    assert.deepEqual(blocks.map((block) => block.what), ["email sign-in", "models"]);
    const wrangler = createRequire(join(api, "package.json"))("wrangler");
    const raw = wrangler.experimental_readRawConfig({ config: join(api, "wrangler.jsonc") }).rawConfig;
    const path = config("turned-on", withTurnOn({ ...raw, main: join(api, "src", "index.ts") }, blocks));
    const run = check(path);
    assert.equal(run.status, 0, run.out);
    assert.match(run.out, /turned-on\.jsonc with --env dev deploys manut-api-dev/);
    const dev = wrangler.unstable_readConfig({ config: path, env: "dev" }, { hideWarnings: true });
    // Codes go out through Resend's HTTP API (2 Dec 2026): nothing is bound for it, and its key is a secret the owner puts
    // with `wrangler secret put`, never a var on the page or in the config.
    assert.deepEqual(dev.send_email ?? [], []);
    assert.equal(dev.vars.RESEND_API_KEY, undefined);
    assert.equal(dev.vars.EMAIL_SIGN_IN, "on");
    for (const name of ["EMAIL_FROM_ADDRESS", "EMAIL_FROM_NAME", "MODEL_DEFAULT_CAP_SATANG"]) {
      assert.equal(typeof dev.vars[name], "string", name);
    }
    // Real answers in dev (item 102l-4, the owner's decision of 3 Dec 2026): the page's lines turn Buddy's chat on, with the one
    // value the API reads as on, and cap each shop's month at the owner's $100. They leave the rate out, so the default 3500
    // satang a dollar, which makes 350000 satang $100, stays in use.
    assert.equal(dev.vars.BUDDY_CHAT, "1");
    assert.equal(dev.vars.MODEL_DEFAULT_CAP_SATANG, "350000");
    assert.equal(dev.vars.MODEL_SATANG_PER_USD, undefined);
    // Staging and production are not touched by turning dev on.
    for (const env of ["staging", "prod"]) {
      const other = wrangler.unstable_readConfig({ config: path, env }, { hideWarnings: true });
      assert.equal(other.vars.EMAIL_SIGN_IN, undefined, env);
      for (const name of ["BUDDY_CHAT", "MODEL_DEFAULT_CAP_SATANG", "MODEL_SATANG_PER_USD"]) {
        assert.equal(other.vars[name], undefined, `${env}: ${name}`);
      }
      assert.deepEqual(other.send_email ?? [], [], env);
    }
  });

  it("refuses a page whose dev lines leave the owner an input the check has no sample for", () => {
    const blocks = [{ what: "x", lines: { vars: { SOMETHING_NEW: "<the owner's value>" } } }];
    assert.throws(() => withTurnOn({ env: { dev: { name: "manut-api-dev" } } }, blocks), /SOMETHING_NEW/);
  });

  it("lets other vars through, the sign-in switch among them", () => {
    const run = check(config("vars", { ...BASE, vars: { EMAIL_SIGN_IN: "off" },
      env: { dev: { name: "manut-api-dev", vars: { WEB_ORIGIN: "https://dev.manut.xyz", ATTEST_MODE: "x" } } } }));
    assert.equal(run.status, 0, run.out);
  });
});
