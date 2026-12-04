// Tests for ports.sh and run.sh, which give each Paradev workspace its own ports (config.toml beside them), run by
// `node --test` (the root `pnpm test`). Each test makes a real git checkout and worktrees of it in a temporary folder,
// copies the real scripts in, and keeps the slots in a temporary folder too (MANUT_PORT_SLOTS), so a run inside a real
// workspace never touches this Mac's own slots. run.sh is run with a stand-in pnpm that prints what it was given.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "paradev-ports-")));
after(() => rmSync(scratch, { recursive: true, force: true }));

// A stand-in pnpm on PATH, which prints its arguments and the ports it was started with, and starts nothing.
const bin = join(scratch, "bin");
mkdirSync(bin);
writeFileSync(join(bin, "pnpm"), '#!/usr/bin/env bash\necho "pnpm $* desktop=${MANUT_DESKTOP_PORT:-unset} e2e=${MANUT_PORT:-unset}"\n');
chmodSync(join(bin, "pnpm"), 0o755);
const PATH = `${bin}:${process.env.PATH}`;

function git(cwd, ...args) {
  const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd, encoding: "utf8", env: { PATH, HOME: scratch } });
  assert.equal(result.status, 0, result.stderr);
}

/** Puts the real scripts into a checkout's .paradev folder, as Paradev checks them out. */
function addScripts(root) {
  mkdirSync(join(root, ".paradev"), { recursive: true });
  for (const name of ["ports.sh", "run.sh"]) {
    copyFileSync(join(here, name), join(root, ".paradev", name));
    chmodSync(join(root, ".paradev", name), 0o755);
  }
}

/** A main checkout with `count` worktrees beside it, each with the scripts, and an empty folder of slots. */
function checkout(name, count) {
  const main = join(scratch, name, "main");
  mkdirSync(main, { recursive: true });
  git(main, "init", "-q");
  git(main, "commit", "-q", "--allow-empty", "-m", "start");
  addScripts(main);
  const worktrees = Array.from({ length: count }, (_, i) => {
    const path = join(scratch, name, `wt${i}`);
    git(main, "worktree", "add", "-q", "-b", `b${i}`, path);
    addScripts(path);
    return path;
  });
  return { main, worktrees, slots: join(scratch, name, "slots") };
}

/** Runs a checkout's script from another folder, with only PATH, HOME and the slots folder. */
function run(root, script, args, slots, status = 0) {
  const result = spawnSync(join(root, ".paradev", script), args, { cwd: scratch, encoding: "utf8", env: { PATH, HOME: scratch, MANUT_PORT_SLOTS: slots } });
  assert.equal(result.status, status, result.stderr);
  return result.stdout + result.stderr;
}

/** A checkout's ports.env as an object, or null when it has none. */
function ports(root) {
  const file = join(root, ".paradev", "ports.env");
  if (!existsSync(file)) return null;
  return Object.fromEntries(readFileSync(file, "utf8").trim().split("\n").map((line) => line.split("=")).map(([k, v]) => [k, Number(v)]));
}

describe("ports.sh claim", () => {
  it("gives each worktree its own slot and block, and keeps a worktree's slot when it runs again", () => {
    const { worktrees: [a, b], slots } = checkout("claim", 2);
    assert.match(run(a, "ports.sh", ["claim"], slots), /took slot 1, ports from 20100/);
    assert.match(run(b, "ports.sh", ["claim"], slots), /took slot 2, ports from 20200/);
    assert.match(run(a, "ports.sh", ["claim"], slots), /kept slot 1/);
    assert.deepEqual(ports(a), {
      MANUT_SLOT: 1,
      MANUT_DESKTOP_PORT: 20100,
      MANUT_API_PORT: 20101,
      MANUT_API_INSPECTOR_PORT: 20102,
      MANUT_WEB_DEV_PORT: 20103,
      MANUT_WEB_PORT: 20104,
      MANUT_PORT: 20110,
      MANUT_MOCK_PORT: 20111,
    });
    assert.equal(readFileSync(join(slots, "1", "worktree"), "utf8").trim(), a);
    assert.equal(readFileSync(join(slots, "2", "worktree"), "utf8").trim(), b);
  });

  it("keeps every block clear of the default ports and of the next block, with room for 16 desktop test workers", () => {
    const { worktrees: [a], slots } = checkout("blocks", 1);
    run(a, "ports.sh", ["claim"], slots);
    const p = ports(a);
    const used = [p.MANUT_DESKTOP_PORT, p.MANUT_API_PORT, p.MANUT_API_INSPECTOR_PORT, p.MANUT_WEB_DEV_PORT, p.MANUT_WEB_PORT];
    // Sixteen workers, each taking the base ports plus 2i (apps/desktop/e2e/standIns.ts).
    for (let i = 0; i < 16; i++) used.push(p.MANUT_PORT + 2 * i, p.MANUT_MOCK_PORT + 2 * i);
    assert.equal(new Set(used).size, used.length);
    for (const port of used) assert.ok(port >= 20100 && port < 20200, `${port} is outside slot 1's block`);
    // Slot 99's block, the last, still ends below macOS's ephemeral range.
    assert.ok(20000 + 100 * 99 + 99 < 49152);
  });

  it("gives the main checkout no slot, so it keeps the default ports", () => {
    const { main, slots } = checkout("main", 0);
    assert.match(run(main, "ports.sh", ["claim"], slots), /this is the main checkout/);
    assert.equal(ports(main), null);
    assert.equal(existsSync(slots), false);
  });

  it("takes back a slot whose worktree is gone or names another slot, and leaves a claim being made alone", () => {
    const { worktrees: [a], slots } = checkout("stale", 1);
    const write = (n, text) => {
      mkdirSync(join(slots, n), { recursive: true });
      if (text !== undefined) writeFileSync(join(slots, n, "worktree"), text);
    };
    write("1", undefined); // a claim being made this moment: no worktree file yet
    write("2", `${join(scratch, "stale", "gone")}\n`); // its worktree was removed without its archive step
    assert.match(run(a, "ports.sh", ["claim"], slots), /took slot 2/);
    assert.equal(existsSync(join(slots, "1", "worktree")), false);

    // A worktree whose ports.env names another slot no longer holds slot 3.
    const { worktrees: [c, d], slots: more } = checkout("moved", 2);
    run(c, "ports.sh", ["claim"], more);
    writeFileSync(join(c, ".paradev", "ports.env"), "MANUT_SLOT=7\n");
    assert.match(run(d, "ports.sh", ["claim"], more), /took slot 1/);
  });

  it("falls back to the default ports when every slot is taken, and still succeeds", () => {
    const { worktrees: [a], slots } = checkout("full", 1);
    // Every slot held: each names a worktree that is there and whose ports.env names that slot back.
    for (let n = 1; n <= 99; n++) {
      const holder = join(scratch, "full", "holders", String(n));
      mkdirSync(join(holder, ".paradev"), { recursive: true });
      writeFileSync(join(holder, ".paradev", "ports.env"), `MANUT_SLOT=${n}\n`);
      mkdirSync(join(slots, String(n)), { recursive: true });
      writeFileSync(join(slots, String(n), "worktree"), `${holder}\n`);
    }
    assert.match(run(a, "ports.sh", ["claim"], slots), /all 99 slots .* are taken/);
    assert.equal(ports(a), null);
  });
});

describe("ports.sh release", () => {
  it("gives the slot back and removes ports.env, so another worktree can take it", () => {
    const { worktrees: [a, b], slots } = checkout("release", 2);
    run(a, "ports.sh", ["claim"], slots);
    assert.match(run(a, "ports.sh", ["release"], slots), /gave back slot 1/);
    assert.equal(existsSync(join(slots, "1")), false);
    assert.equal(ports(a), null);
    assert.match(run(b, "ports.sh", ["claim"], slots), /took slot 1/);
  });

  it("succeeds with no slot, and never frees a slot that another worktree holds", () => {
    const { worktrees: [a, b], slots } = checkout("theirs", 2);
    assert.match(run(a, "ports.sh", ["release"], slots), /held no slot/);
    run(b, "ports.sh", ["claim"], slots);
    writeFileSync(join(a, ".paradev", "ports.env"), "MANUT_SLOT=1\n");
    assert.match(run(a, "ports.sh", ["release"], slots), /held no slot/);
    assert.equal(readFileSync(join(slots, "1", "worktree"), "utf8").trim(), b);
  });

  it("refuses anything but claim or release", () => {
    const { worktrees: [a], slots } = checkout("usage", 1);
    assert.match(run(a, "ports.sh", ["free"], slots, 2), /usage: ports.sh claim\|release/);
  });
});

describe("run.sh", () => {
  it("starts each server on the workspace's own ports, claiming a slot first when the workspace has none", () => {
    const { worktrees: [a], slots } = checkout("run", 1);
    const desktop = run(a, "run.sh", ["desktop"], slots);
    assert.match(desktop, /took slot 1/);
    assert.match(desktop, /pnpm --filter @manut\/desktop dev desktop=20100 e2e=20110/);
    assert.match(run(a, "run.sh", ["web"], slots), /pnpm --filter @manut\/web dev --port 20103 --strictPort/);
    assert.match(run(a, "run.sh", ["api"], slots), /pnpm --filter @manut\/api dev --port 20101 --inspector-port 20102/);
  });

  it("keeps each server's own port in the main checkout", () => {
    const { main, slots } = checkout("runmain", 0);
    assert.match(run(main, "run.sh", ["desktop"], slots), /localhost:5207[\s\S]*pnpm --filter @manut\/desktop dev desktop=unset e2e=unset/);
    assert.match(run(main, "run.sh", ["web"], slots), /^pnpm --filter @manut\/web dev desktop/m);
    assert.match(run(main, "run.sh", ["api"], slots), /^pnpm --filter @manut\/api dev desktop/m);
  });

  it("takes only MANUT_<NAME>=<digits> lines from ports.env and never runs it", () => {
    const { worktrees: [a], slots } = checkout("runsafe", 1);
    run(a, "ports.sh", ["claim"], slots);
    const file = join(a, ".paradev", "ports.env");
    writeFileSync(file, `${readFileSync(file, "utf8")}MANUT_PORT=$(touch ${join(a, "ran")})\ntouch ${join(a, "ran2")}\nPATH=/nowhere\n`);
    assert.match(run(a, "run.sh", ["desktop"], slots), /desktop=20100 e2e=20110/);
    assert.equal(existsSync(join(a, "ran")), false);
    assert.equal(existsSync(join(a, "ran2")), false);
  });

  it("refuses a terminal it does not know", () => {
    const { main, slots } = checkout("runusage", 0);
    assert.match(run(main, "run.sh", ["tauri"], slots, 2), /usage: run.sh desktop\|web\|api/);
  });
});

describe("config.toml's ports", () => {
  const config = readFileSync(join(here, "config.toml"), "utf8");
  it("claims a slot at setup, gives it back at archive, and starts every terminal but tauri through run.sh", () => {
    assert.match(config, /\[setup\]\nrun = \[[^\]]*"\.\/\.paradev\/ports\.sh claim"/);
    assert.match(config, /\[archive\]\nrun = \["\.\/\.paradev\/ports\.sh release"\]/);
    for (const name of ["desktop", "web", "api"]) assert.match(config, new RegExp(`\\[terminals\\.${name}\\]\\nrun = "\\./\\.paradev/run\\.sh ${name}"`));
    assert.match(config, /\[terminals\.tauri\]\nrun = "pnpm --filter @manut\/desktop tauri dev"/);
  });
  it("keeps ports.env out of git", () => {
    assert.match(readFileSync(join(here, "..", ".gitignore"), "utf8"), /^\.paradev\/ports\.env$/m);
  });
});

describe("portsEnv.mjs, which the Playwright configs load", async () => {
  const { loadWorkspacePorts } = await import("./portsEnv.mjs");
  const file = join(scratch, "loader.env");
  writeFileSync(file, "MANUT_SLOT=1\nMANUT_DESKTOP_PORT=20100\nMANUT_WEB_PORT=20104\nMANUT_PORT=20110\nMANUT_MOCK_PORT=20111\nMANUT_MOCK_PORT=$(x)\nPATH=/nowhere\n");

  it("fills only the three test ports, and only those not set already", () => {
    const env = { MANUT_PORT: "6000", PATH: "/bin" };
    loadWorkspacePorts(env, file);
    assert.deepEqual(env, { MANUT_PORT: "6000", PATH: "/bin", MANUT_WEB_PORT: "20104", MANUT_MOCK_PORT: "20111" });
  });

  it("changes nothing where there is no ports.env, as in CI and the main checkout", () => {
    const env = {};
    loadWorkspacePorts(env, join(scratch, "none.env"));
    assert.deepEqual(env, {});
  });
});
