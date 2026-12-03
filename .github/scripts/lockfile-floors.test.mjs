// Tests for the lowest versions the lockfiles may hold (item 204), run by `node --test` (the root `pnpm test` does, and
// CI's Desktop tests job). A package listed here has a published security advisory, and its lockfile was raised past the
// fix by hand: by an override in pnpm-workspace.yaml where no release of the package that brings it carries the fix yet,
// or by updating the packages that bring it, as for glib. Nothing else would notice that dropping the override too early,
// a later install or an update that holds one package back put the vulnerable version back: Dependabot would raise the
// alert again, on main and a day late. This reads each lockfile and fails first, naming the advisory.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** One floor per advisory. `floor` is the first patched version, as the advisory states it, and `holds` says what keeps the
 *  lockfile above it, so a failure names the thing to put back. */
const FLOORS = [
  {
    lockfile: "pnpm-lock.yaml",
    name: "ws",
    floor: "8.23.0",
    advisory: "GHSA-37g9-w4hg-h9qr (Dependabot alert 9)",
    holds: "pnpm-workspace.yaml's override holds it up while miniflare asks for the vulnerable version: put the override back",
  },
  {
    lockfile: "apps/desktop/src-tauri/Cargo.lock",
    name: "glib",
    floor: "0.20.0",
    advisory: "GHSA-wrw7-89jp-8q8g (Dependabot alert 2)",
    holds: "Tauri's Linux stack brings it, and tauri 2.13 or later is the first to ask for a fixed one: update tauri and its plugins together",
  },
];

const escapeForRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every version of `name` that a lockfile lists. pnpm writes `name@1.2.3:` for each package, quoted when the name starts
 *  with `@`, and may follow the version with a peer suffix in parentheses; Cargo.lock writes `name = "x"` and then
 *  `version = "1.2.3"` on the next line. Both kinds are told apart by the file's name. */
function versionsIn(file, text, name) {
  const pattern = file.endsWith("Cargo.lock")
    ? new RegExp(`^name = "${escapeForRegExp(name)}"\\r?\\nversion = "([^"]+)"`, "gm")
    : new RegExp(`^ {2}'?${escapeForRegExp(name)}@(\\d[^'(:\\s]*)[^:\\n]*:`, "gm");
  return [...new Set([...text.matchAll(pattern)].map((match) => match[1]))];
}

/** Whether `version` sorts below `floor`: by major, minor and patch, and a pre-release of the floor itself is below it. */
function isBelow(version, floor) {
  const [numbers, ...pre] = version.split("-");
  const have = numbers.split(".").map(Number);
  const want = floor.split(".").map(Number);
  for (let i = 0; i < want.length; i += 1) {
    if ((have[i] ?? 0) !== want[i]) return (have[i] ?? 0) < want[i];
  }
  return pre.length > 0;
}

describe("the lockfiles' floors", () => {
  for (const { lockfile, name, floor, advisory, holds } of FLOORS) {
    it(`${lockfile} holds no ${name} below ${floor}, which ${advisory} calls vulnerable`, () => {
      const versions = versionsIn(lockfile, readFileSync(join(root, lockfile), "utf8"), name);
      assert.notEqual(
        versions.length,
        0,
        `${name} is no longer in ${lockfile}: nothing brings it, so delete its floor from lockfile-floors.test.mjs, and any ` +
          "override that held it up.",
      );
      const low = versions.filter((version) => isBelow(version, floor));
      assert.deepEqual(low, [], `${lockfile} holds ${name} ${low.join(", ")}, below ${floor}. ${holds}.`);
    });
  }
});

describe("the lockfile readers", () => {
  const pnpm = [
    "packages:",
    "",
    "  ws@8.21.0:",
    "    resolution: {integrity: sha512-x}",
    "  ws@7.5.14:",
    "  isomorphic-ws@5.0.0:",
    "  '@types/ws@8.5.0':",
    "snapshots:",
    "  ws@8.21.0: {}",
    "  ws@8.22.0(bufferutil@4.0.8):",
    "      ws: 8.21.0",
  ].join("\n");

  it("read each version of one pnpm package once, and no other package's", () => {
    assert.deepEqual(versionsIn("pnpm-lock.yaml", pnpm, "ws").sort(), ["7.5.14", "8.21.0", "8.22.0"]);
    assert.deepEqual(versionsIn("pnpm-lock.yaml", pnpm, "isomorphic-ws"), ["5.0.0"]);
    assert.deepEqual(versionsIn("pnpm-lock.yaml", pnpm, "left-pad"), []);
  });

  it("read a scoped pnpm package, quoted as pnpm writes it", () => {
    assert.deepEqual(versionsIn("pnpm-lock.yaml", pnpm, "@types/ws"), ["8.5.0"]);
  });

  it("read each version of one crate from Cargo.lock, and not a crate whose name only starts the same", () => {
    const cargo = [
      '[[package]]\nname = "glib"\nversion = "0.18.5"\nsource = "registry+https://github.com/rust-lang/crates.io-index"',
      '[[package]]\nname = "glib-sys"\nversion = "0.18.1"',
      '[[package]]\nname = "glib"\nversion = "0.22.11"',
    ].join("\n\n");
    assert.deepEqual(versionsIn("Cargo.lock", cargo, "glib"), ["0.18.5", "0.22.11"]);
  });

  it("put a version below its floor by major, minor and patch, and a pre-release of the floor below it too", () => {
    assert.equal(isBelow("8.21.0", "8.23.0"), true);
    assert.equal(isBelow("8.22.9", "8.23.0"), true);
    assert.equal(isBelow("7.99.99", "8.23.0"), true);
    assert.equal(isBelow("8.23.0", "8.23.0"), false);
    assert.equal(isBelow("8.23.1", "8.23.0"), false);
    assert.equal(isBelow("9.0.0", "8.23.0"), false);
    assert.equal(isBelow("8.23.0-rc.1", "8.23.0"), true);
    assert.equal(isBelow("8.24.0-rc.1", "8.23.0"), false);
  });
});
