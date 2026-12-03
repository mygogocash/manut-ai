// Builds the iPhone and iPad app for the iOS Simulator, runs it on one, and keeps what it showed (item 240). The
// Simulator is the only place this Mac can run the app without the owner's Apple team (item 243), and it needs no
// signing. Nothing here touches a real iPhone, opens the Simulator's window or clicks anything: the device boots
// headless, the app's lines are read from the Simulator's own log, and the screenshots come from `simctl io`.
//
//   node apps/phone/scripts/ios-sim.mjs [--spike | --tour] [--device <name or UDID>] [--no-build] [--keep-booted]
//
// - No mode: the app as people get it, for the API in `VITE_API_ORIGIN` (practice only without one); one screenshot once
//   it has settled.
// - `--spike`: the spike page (spike/checks.ts) in place of the app. Prints each check's line and fails unless all pass.
// - `--tour`: the app, driven by its tour (src/tour.ts) through the pairing screen and Practice mode, with a screenshot
//   at each stop the tour names; then its Live Activity (item 242), shown from the Settings app's screen, where the
//   Dynamic Island holds it: compact, then expanded by the alerting update the push plugin's preview sends, in a burst
//   of screenshots, since a Simulator's screenshot holds the island only while it moves.
//
// Both `--spike` and `--tour` build with the shell's `spike` feature, the only build with the command that prints the
// page's lines; the app people install has neither. The build is a debug one, kept in its own Cargo target folder.
// Screenshots and the app's output land in a new folder under the system's temporary folder, named at the end.

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PHONE = fileURLToPath(new URL("..", import.meta.url));
const APP = join(PHONE, "src-tauri/gen/apple/build/arm64-sim/Manut AI.app");
const BUNDLE_ID = JSON.parse(readFileSync(join(PHONE, "src-tauri/tauri.conf.json"), "utf8")).identifier;

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};
const mode = flag("--spike") ? "spike" : flag("--tour") ? "tour" : "app";
const wanted = option("--device", "iPhone 18 Pro");
const out = mkdtempSync(join(tmpdir(), `manut-phone-${mode}-`));

function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, { stdio: options.capture ? "pipe" : "inherit", encoding: "utf8", ...options });
  if (result.status !== 0 && !options.allowFailure) {
    throw new Error(`${command} ${commandArgs.join(" ")} exited with ${result.status}${result.stderr ? `: ${result.stderr.trim()}` : ""}`);
  }
  return result;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The Simulator by UDID, or the newest runtime's device with that name.
function findDevice(nameOrUdid) {
  const listed = JSON.parse(run("xcrun", ["simctl", "list", "devices", "available", "-j"], { capture: true }).stdout).devices;
  const runtimes = Object.keys(listed).filter((r) => r.includes("iOS")).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const runtime of runtimes) {
    const found = listed[runtime].find((d) => d.udid === nameOrUdid || d.name === nameOrUdid);
    if (found) return found;
  }
  throw new Error(`no available Simulator named ${nameOrUdid}; \`xcrun simctl list devices available\` lists them`);
}

if (!flag("--no-build")) {
  const env = {
    ...process.env,
    CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? "4",
    CARGO_TARGET_DIR: process.env.CARGO_TARGET_DIR ?? join(homedir(), "Library/Caches/manut-ai-cargo-target-phone"),
    VITE_PHONE_SPIKE: mode === "spike" ? "1" : "",
    VITE_PHONE_TOUR: mode === "tour" ? "1" : "",
    // The tour starts where a person with no Mac starts, on the live pairing screen, which a build has only with an API
    // to reach: the dev API unless another is given. It reads nothing there but the public health answer.
    VITE_API_ORIGIN: process.env.VITE_API_ORIGIN ?? (mode === "tour" ? "https://dev.manut.xyz" : ""),
  };
  const build = ["--config.verify-deps-before-run=false", "tauri", "ios", "build", "--debug", "--target", "aarch64-sim", "--ci"];
  if (mode !== "app") build.push("--features", "spike");
  run("pnpm", build, { cwd: PHONE, env });
}
if (!existsSync(APP)) throw new Error(`no app at ${APP}; build it first`);

const device = findDevice(wanted);
const booted = device.state === "Booted";
// `-b` boots it when it is not already, then waits until it has finished booting.
run("xcrun", ["simctl", "bootstatus", device.udid, "-b"], { capture: true });
let failed = false;
let logStream = null;
let output = "";
try {
  run("xcrun", ["simctl", "install", device.udid, APP]);
  // The app's standard output reaches the Simulator's system log, not a file or a terminal: Tauri's iOS entry point sends
  // it there (`log_stdout`, as "[stdout] ..." under the app's bundle id, at info level, in a debug build). So the log is
  // read from before the launch, and a line is found wherever its prefix starts.
  logStream = spawn("xcrun", ["simctl", "spawn", device.udid, "log", "stream", "--level", "info", "--style", "compact", "--predicate", `subsystem == "${BUNDLE_ID}"`], { stdio: ["ignore", "pipe", "pipe"] });
  logStream.stdout.setEncoding("utf8");
  logStream.stdout.on("data", (chunk) => {
    output += chunk;
  });
  await sleep(1_000);
  run("xcrun", ["simctl", "launch", "--terminate-running-process", device.udid, BUNDLE_ID], { capture: true });
  const shot = (name) => run("xcrun", ["simctl", "io", device.udid, "screenshot", join(out, `${name}.png`)], { capture: true });
  // The Live Activity in the Dynamic Island (item 242), which iOS shows only while another app is in front: Settings is
  // brought forward, the island shows the activity compact, and the plugin's alerting update (PushPreview.swift) expands
  // it a few seconds later. A Simulator's screenshot holds the island only while it moves (3 Dec 2026: the frames
  // between showed none), so it is taken four times a second for 16 seconds, each frame named by its milliseconds since
  // Settings was asked for; the frames where the island appears, shrinks or grows are the ones to look at. Then the app
  // is brought back for the tour's next stop.
  const alerts = () => output.split("MANUT_TOUR ISLAND-ALERT").length - 1;
  const island = async (name, at) => {
    const before = alerts();
    run("xcrun", ["simctl", "launch", device.udid, "com.apple.Preferences"], { capture: true });
    const started = Date.now();
    let frame = 0;
    let alertAt = null;
    while (Date.now() - started < 16_000) {
      if (alertAt === null && alerts() > before) alertAt = Date.now() - started;
      shot(`${at}-island-${name}-${String(frame++).padStart(2, "0")}-${Date.now() - started}ms`);
      await sleep(250);
    }
    console.log(`island ${name}: the alerting update went at ${alertAt ?? "no time seen"} ms`);
    run("xcrun", ["simctl", "launch", device.udid, BUNDLE_ID], { capture: true });
  };
  const lines = (prefix) => output.split(/\r?\n/).flatMap((l) => (l.includes(prefix) ? [l.slice(l.indexOf(prefix)).trim()] : []));

  if (mode === "app") {
    await sleep(8_000);
    shot("app");
  } else {
    // The page prints a line per check or per stop of the tour, then DONE. A stop's screenshot is taken when its line
    // appears; the tour holds each stop long enough for that.
    const prefix = mode === "spike" ? "MANUT_SPIKE " : "MANUT_TOUR ";
    const seen = new Set();
    // Three minutes: the tour's stops, then the Live Activity's, which wait on another app and back.
    const deadline = Date.now() + 180_000;
    let done = false;
    while (!done && Date.now() < deadline) {
      for (const line of lines(prefix)) {
        if (seen.has(line)) continue;
        seen.add(line);
        console.log(line);
        if (line.startsWith(`${prefix}DONE`)) done = true;
        else if (mode === "tour" && line.startsWith(`${prefix}STOP `)) shot(`${String(seen.size).padStart(2, "0")}-${line.slice(prefix.length + 5).split(" ")[0]}`);
        else if (mode === "tour" && line.startsWith(`${prefix}ISLAND `)) await island(line.slice(prefix.length + 7).split(" ")[0], String(seen.size).padStart(2, "0"));
      }
      if (!done) await sleep(250);
    }
    if (mode === "spike") shot("spike");
    if (!done) {
      console.log(`no DONE line within three minutes; the app's output is in ${out}`);
      failed = true;
    }
    if ([...seen].some((l) => l.startsWith(`${prefix}FAIL`))) failed = true;
  }
} finally {
  logStream?.kill("SIGTERM");
  run("xcrun", ["simctl", "terminate", device.udid, BUNDLE_ID], { capture: true, allowFailure: true });
  writeFileSync(join(out, "log.txt"), output);
  // A device this script booted is shut down again, unless asked to keep it for another run.
  if (!booted && !flag("--keep-booted")) run("xcrun", ["simctl", "shutdown", device.udid], { capture: true, allowFailure: true });
}
console.log(`${device.name} (${device.udid}): screenshots and the app's output in ${out}`);
process.exitCode = failed ? 1 : 0;
