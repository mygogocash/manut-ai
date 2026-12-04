// Lets the two Playwright configs take a Paradev workspace's own test ports (.paradev/ports.env, which ports.sh writes)
// with no `set -a; . .paradev/ports.env` first, so an agent running the browser tests in a workspace never meets another
// workspace's servers. Only the three names the configs read are taken, only as digits, and only when unset, so a port
// given on the command line, and every run in CI or in the main checkout (which have no ports.env), stay as they were.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const NAMES = new Set(["MANUT_PORT", "MANUT_MOCK_PORT", "MANUT_WEB_PORT"]);

/** Fills `env`'s unset test ports from ports.env (the file beside this module unless `file` names another). */
export function loadWorkspacePorts(env, file = join(dirname(fileURLToPath(import.meta.url)), "ports.env")) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const match = /^(MANUT_[A-Z_]+)=(\d+)$/.exec(line.trim());
    if (match && NAMES.has(match[1]) && !env[match[1]]) env[match[1]] = match[2];
  }
}
