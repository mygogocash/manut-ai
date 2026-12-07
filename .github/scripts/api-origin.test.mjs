// Tests for the API address check a desktop build runs first (api-origin.mjs, item 305b): a release never carries the dev
// API's address, and both workflows run the check in every job that builds, before the build. Run by `node --test` (the
// root `pnpm test` does).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { DEV_API_HOSTS, MAX_ORIGIN_LENGTH, checkBuildOrigin } from "./api-origin.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const read = (path) => readFileSync(join(root, path), "utf8");
/** A workflow without its comment lines, so a rule is checked against what runs. */
const code = (path) =>
  read(path)
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"))
    .join("\n");

/** Made-up production address: no real production API has a public address yet. */
const PROD = "https://api.example.com";

describe("checkBuildOrigin: a release", () => {
  it("accepts a production origin and gives it back bare", () => {
    assert.deepEqual(checkBuildOrigin("release", PROD), { ok: true, origin: PROD });
    assert.deepEqual(checkBuildOrigin("release", ` ${PROD}/ `), { ok: true, origin: PROD });
    assert.deepEqual(checkBuildOrigin("release", "https://api.example.com:8443"), { ok: true, origin: "https://api.example.com:8443" });
  });

  it("accepts no address, the owner's state today, as a build with none", () => {
    for (const raw of [undefined, "", "   "]) assert.deepEqual(checkBuildOrigin("release", raw), { ok: true, origin: "" });
  });

  it("refuses the dev API in every spelling the app would read as it", () => {
    for (const raw of ["https://dev.manut.xyz", "https://dev.manut.xyz/", "HTTPS://DEV.MANUT.XYZ", "https://dev.manut.xyz:443"]) {
      const result = checkBuildOrigin("release", raw);
      assert.equal(result.ok, false, raw);
      assert.match(result.reason, /dev API/);
    }
  });

  it("refuses a development, staging, preview or workers.dev host", () => {
    for (const raw of [
      "https://staging.manut.xyz",
      "https://api.dev.example.com",
      "https://preview.example.com",
      "https://manut-api-dev.example.com",
      "https://manut-api-staging.example.com",
      "https://manut-api.someone.workers.dev",
    ]) {
      assert.equal(checkBuildOrigin("release", raw).ok, false, raw);
    }
  });

  it("refuses the nightly's address, whatever it is", () => {
    const result = checkBuildOrigin("release", "https://edge.example.net", "https://edge.example.net/");
    assert.equal(result.ok, false);
    assert.match(result.reason, /MANUT_NIGHTLY_API_ORIGIN/);
    // A different nightly address, or one that does not parse, does not stop a good release address.
    assert.equal(checkBuildOrigin("release", PROD, "https://dev.manut.xyz").ok, true);
    assert.equal(checkBuildOrigin("release", PROD, "not a url").ok, true);
  });

  it("refuses anything that is not a bare https origin", () => {
    for (const raw of [
      "http://api.example.com",
      "api.example.com",
      "https://api.example.com/v1",
      "https://api.example.com?x=1",
      "https://api.example.com?",
      "https://api.example.com#",
      "https://user:pass@api.example.com",
      "https://localhost",
      "https://127.0.0.1",
      "https://[::1]",
      "https://[::]",
      "https://[0:0:0:0:0:0:0:1]",
      "https://[::ffff:127.0.0.1]",
      "https://[::ffff:127.255.255.254]",
      "https://[::ffff:0.0.0.0]",
      "ftp://api.example.com",
    ]) {
      assert.equal(checkBuildOrigin("release", raw).ok, false, raw);
    }
  });

  it("refuses an address one character past the limit and takes one at it", () => {
    const at = `https://${"a".repeat(MAX_ORIGIN_LENGTH - "https://".length - ".com".length)}.com`;
    assert.equal(at.length, MAX_ORIGIN_LENGTH);
    // The host is too long for DNS but the check is about length here, and URL parses it.
    assert.notEqual(checkBuildOrigin("release", at).reason, "the address is too long to be an origin");
    assert.deepEqual(checkBuildOrigin("release", `${at}x`), { ok: false, reason: "the address is too long to be an origin" });
  });

  it("refuses a channel it does not know", () => {
    assert.equal(checkBuildOrigin("stable", PROD).ok, false);
  });
});

describe("checkBuildOrigin: spellings of the same host and the text the app reads", () => {
  it("reads a terminal dot as the same host, so no release check is slipped past", () => {
    for (const raw of ["https://dev.manut.xyz.", "https://edge.workers.dev.", "https://api.staging.example.com.."]) {
      assert.equal(checkBuildOrigin("release", raw).ok, false, raw);
    }
    const nightly = checkBuildOrigin("release", "https://edge.example.net.", "https://edge.example.net");
    assert.equal(nightly.ok, false);
    assert.match(nightly.reason, /nightly/);
    assert.equal(checkBuildOrigin("release", "https://edge.example.net", "https://edge.example.net.").ok, false);
    assert.deepEqual(checkBuildOrigin("release", "https://api.example.com.:8443"), { ok: true, origin: "https://api.example.com:8443" });
  });

  it("refuses text without `://`, which the app would read as a different address", () => {
    for (const raw of ["https:api.example.com", "https:/api.example.com", "api.example.com"]) {
      const result = checkBuildOrigin("release", raw);
      assert.equal(result.ok, false, raw);
      assert.match(result.reason, /https:\/\//);
      assert.equal(checkBuildOrigin("nightly", raw).ok, false, raw);
    }
    assert.equal(checkBuildOrigin("release", "HTTPS://api.example.com/").ok, true);
  });
});

describe("checkBuildOrigin: a nightly", () => {
  it("takes the dev API, as the owner chose", () => {
    assert.deepEqual(checkBuildOrigin("nightly", "https://dev.manut.xyz/"), { ok: true, origin: "https://dev.manut.xyz" });
  });

  it("still refuses what is not an https origin", () => {
    assert.equal(checkBuildOrigin("nightly", "http://dev.manut.xyz").ok, false);
    assert.equal(checkBuildOrigin("nightly", "https://dev.manut.xyz/v1").ok, false);
  });
});

describe("api-origin.mjs as the workflows run it", () => {
  const run = (channel, env) =>
    spawnSync(process.execPath, [join(here, "api-origin.mjs"), channel], { env: { PATH: process.env.PATH, ...env }, encoding: "utf8" });

  it("fails a release given the dev API, with the reason as a workflow error", () => {
    const out = run("release", { MANUT_API_ORIGIN: "https://dev.manut.xyz" });
    assert.equal(out.status, 1);
    assert.match(out.stderr, /^::error::MANUT_API_ORIGIN: a release must not carry the dev API/);
    assert.equal(out.stdout, "");
  });

  it("fails a release given the nightly's address", () => {
    const out = run("release", { MANUT_API_ORIGIN: PROD, MANUT_NIGHTLY_API_ORIGIN: PROD });
    assert.equal(out.status, 1);
  });

  it("passes a release with no address or a production one", () => {
    assert.equal(run("release", {}).stdout, "origin=\n");
    assert.equal(run("release", { MANUT_API_ORIGIN: PROD, MANUT_NIGHTLY_API_ORIGIN: "https://dev.manut.xyz" }).stdout, `origin=${PROD}\n`);
  });
});

describe("the dev host list", () => {
  it("names exactly the dev Worker's routes in apps/api/wrangler.jsonc", () => {
    const wrangler = read("apps/api/wrangler.jsonc");
    const dev = wrangler.slice(wrangler.indexOf('"manut-api-dev"'));
    const routes = dev.slice(0, dev.indexOf("\n      \"vars\"")).match(/"pattern":\s*"([^"]+)"/g) ?? [];
    const hosts = routes.map((r) => r.match(/"pattern":\s*"([^"/]+)/)[1]);
    assert.ok(hosts.length > 0, "the dev block has a route");
    assert.deepEqual([...hosts].sort(), [...DEV_API_HOSTS].sort());
  });
});

describe("the workflows run the check before they build", () => {
  /** Where a job's first build starts, or -1 for a job that builds nothing. */
  const builds = (text) => text.indexOf("tauri-apps/tauri-action@");

  it("checks the release in every job that builds, before its first build, with both variables", () => {
    const release = code(".github/workflows/release-desktop.yml");
    const jobs = release.slice(release.indexOf("\njobs:\n")).split(/\n {2}(?=[a-z][a-z-]*:\n)/).slice(1);
    const building = jobs.filter((job) => builds(job) !== -1);
    assert.equal(building.length, 3);
    for (const job of building) {
      const check = job.indexOf("node .github/scripts/api-origin.mjs release");
      assert.notEqual(check, -1, job.slice(0, 20));
      assert.ok(check < builds(job), `${job.slice(0, 20)}: checked before the build`);
      const step = job.slice(job.lastIndexOf("- name:", check), check);
      assert.match(step, /MANUT_API_ORIGIN: \$\{\{ vars\.MANUT_API_ORIGIN \}\}/);
      assert.match(step, /MANUT_NIGHTLY_API_ORIGIN: \$\{\{ vars\.MANUT_NIGHTLY_API_ORIGIN \}\}/);
    }
    // A release build is never given the nightly's address as its own.
    assert.doesNotMatch(release, /MANUT_API_ORIGIN: \$\{\{ vars\.MANUT_NIGHTLY_API_ORIGIN \}\}/);
    assert.doesNotMatch(release, /api-origin\.mjs nightly/);
  });

  it("checks the nightly's address in its build job, before the build", () => {
    const nightly = code(".github/workflows/nightly-desktop.yml");
    const check = nightly.indexOf("node .github/scripts/api-origin.mjs nightly");
    assert.notEqual(check, -1);
    assert.ok(check < builds(nightly));
    assert.match(nightly.slice(nightly.lastIndexOf("- name:", check), check), /MANUT_API_ORIGIN: \$\{\{ vars\.MANUT_NIGHTLY_API_ORIGIN \}\}/);
  });
});
