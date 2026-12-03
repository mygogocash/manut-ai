// The ACP registry pin script's own decisions (item 202): which npm manifest a registry entry's package is looked up at, and
// which command npm would run from it. Importing the script reads and writes nothing; it fetches only when started itself.
// Run by the desktop's own `test` script after vitest, so by CI's desktop job and the root `pnpm test` alike.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { manifestUrl, npmBin, splitSpec } from "./pin-acp-registry.mjs";

test("a package npm would take is looked up at its own manifest, a scoped name's one slash escaped", () => {
  assert.deepEqual(splitSpec("@scope/name@1.2.3"), ["@scope/name", "1.2.3"]);
  assert.equal(manifestUrl("dirac-cli@0.6.2"), "https://registry.npmjs.org/dirac-cli/0.6.2");
  assert.equal(manifestUrl("@ibm/bob@2.1.0"), "https://registry.npmjs.org/@ibm%2fbob/2.1.0");
  assert.equal(manifestUrl("opencode-ai"), "https://registry.npmjs.org/opencode-ai/latest");
  assert.equal(manifestUrl("@scope/pkg@1.0.0-beta.1+build.5"), "https://registry.npmjs.org/@scope%2fpkg/1.0.0-beta.1+build.5");
  assert.equal(manifestUrl("JSONStream@next"), "https://registry.npmjs.org/JSONStream/next");
});

test("a name or version that could reach another package's manifest is never looked up (CodeQL #23)", () => {
  for (const spec of [
    // a second slash in the name, which `replace` left as a slash: `/../..` then climbed out of the package
    "@a/b/../../evil@1.0.0", "@a/b/c", "a/b",
    // a version that is a path, plainly or written with `%`, which the URL reads as `..` all the same
    "probe@../evil/1.0.0", "probe@%2e%2e/evil", "probe@1.0.0/../../evil",
    // what npm does not take as a name at all
    "../evil", ".hidden", "_private", "@/x", "@a/", "a b", "probe@1;rm", `${"x".repeat(215)}@1.0.0`,
  ]) {
    assert.equal(manifestUrl(spec), null, spec);
  }
});

test("every package in the pinned registry still has its address, so the check changes nothing that is offered today", () => {
  const registry = JSON.parse(readFileSync(new URL("../src-tauri/acp-registry/registry.json", import.meta.url), "utf8"));
  const pin = JSON.parse(readFileSync(new URL("../src-tauri/acp-registry/pin.json", import.meta.url), "utf8"));
  const specs = registry.agents.map((a) => a?.distribution?.npx?.package).filter((spec) => typeof spec === "string");
  assert.ok(specs.length > 0);
  for (const spec of specs) assert.ok(manifestUrl(spec)?.startsWith("https://registry.npmjs.org/"), spec);
  for (const spec of Object.keys(pin.bins)) assert.ok(specs.includes(spec), spec);
});

test("the command is the one npm exec would pick, or none when npm would not pick one", () => {
  assert.equal(npmBin({ name: "@acme/agent", bin: "dist/cli.js" }), "agent");
  assert.equal(npmBin({ name: "acme", bin: { acme: "a.js", "acme-acp": "b.js" } }), "acme");
  assert.equal(npmBin({ name: "acme", bin: { one: "a.js", two: "a.js" } }), "one");
  assert.equal(npmBin({ name: "acme", bin: { one: "a.js", two: "b.js" } }), null);
  assert.equal(npmBin({ name: "acme" }), null);
});
