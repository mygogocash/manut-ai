#!/usr/bin/env node
// Checks, in real Chromium, that the runner's stopAway (lib.mjs) stops a page's request and socket to another address before
// either leaves this computer, and counts each without its query. It opens no window and writes nothing:
//   node docs/ux/m0/1107/baseline/check-stop.mjs
// Both addresses are under .invalid (RFC 2606), which never resolves, so even a broken stopAway sends nothing to anyone: the
// request would then fail on its name instead of on the route, and the check says FAIL.
// Exit status: 0 when both were stopped and counted, 1 when one was not, 2 when the check could not run.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { newNetwork, stopAway } from "./lib.mjs";

/** How long the check waits for each signal (the request's failure, the socket's close) before it counts it as not seen. */
const WAIT_MS = 5_000;
const REQUEST = "https://api.example.invalid/away?key=abc";
const SOCKET = "wss://socket.example.invalid/away?token=abc";

async function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const root = execFileSync("git", ["-C", here, "rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const { chromium } = createRequire(join(root, "apps", "desktop", "package.json"))("@playwright/test");
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const network = newNetwork();
    await stopAway(context, network);
    let answered = 0;
    context.on("response", () => answered++);
    // the route's abort fails the request with this error; a request that went out and found no such name fails with another
    const failed = context.waitForEvent("requestfailed", { timeout: WAIT_MS }).then((r) => r.failure()?.errorText ?? "unknown", () => "no failure seen");
    const page = await context.newPage();
    let socketsSeen = 0;
    page.on("websocket", () => socketsSeen++);
    await page.setContent("<!doctype html><title>check</title>");
    const seen = await page.evaluate(
      async ({ request, socket, wait }) => {
        const fetched = await fetch(request).then(() => "answered", () => "refused");
        const closed = await new Promise((done) => {
          const ws = new WebSocket(socket);
          ws.onopen = () => done("opened");
          ws.onclose = () => done("closed");
          setTimeout(() => done("no answer"), wait);
        });
        return { fetched, closed };
      },
      { request: REQUEST, socket: SOCKET, wait: WAIT_MS },
    );
    const failure = await failed;
    const counted = ["https://api.example.invalid/away", "wss://socket.example.invalid/away"];
    const checks = [
      ["the request was refused in the page, with no answer from anywhere", seen.fetched === "refused" && answered === 0],
      [`it failed on the route (${failure})`, failure === "net::ERR_FAILED"],
      ["the socket closed in the page and never reached the network", seen.closed === "closed" && socketsSeen === 0],
      ["both were counted, without their queries", network.blocked === 2 && JSON.stringify(network.blockedTo) === JSON.stringify(counted)],
    ];
    for (const [what, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
    return checks.every(([, ok]) => ok) ? 0 : 1;
  } finally {
    await browser.close();
  }
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(`The check did not run: ${e.message}`);
    process.exit(2);
  },
);
