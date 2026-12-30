import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { experimental_readRawConfig, unstable_readConfig, unstable_startWorker } from "wrangler";
import { SAMPLES, turnOnBlocks, withTurnOn } from "./turn-on-lines.mjs";

// One origin (docs/pilot-api.md): the API Worker (wrangler.jsonc) answers /v1/* and /relay/* and hands every
// other path to the pages Worker (wrangler.web.jsonc) over its WEB service binding. The API Worker must have no
// static assets: Cloudflare runs a Worker with assets behind an internal router that does not pass ctx.access,
// and the admin gate needs it. test/pages.test.ts covers the hand-off and the page headers in workerd; this
// checks what only the configuration and running Workers can show:
//   1. in every environment, the API Worker has no assets and binds WEB to that environment's pages Worker;
//   2. the pages Worker, started as `wrangler dev` starts it (custom build, assets, single-page fallback), serves
//      every page with its headers, whether or not the browser sends fetch metadata (older phones do not);
//   3. the API Worker, started beside it, hands it the pages and keeps every API path;
//   4. every environment, and the test Worker's own config, binds the same ingress limiters, and no limiter's namespace id is
//      used twice in any of them (item 143);
//   5. turning on (docs/turning-on.md, "Turning on for Cohort A"): the committed dev block keeps email sign-in off, and the
//      dev lines that page gives, added with nothing else, give a Worker that sends a sign-in code through Resend;
//   6. webhook addresses (items 109 and 192): dev alone turns them on, with the relay on beside them, and staging and
//      production leave HOOKS_ENABLED unset until the owner turns them on there;
//   7. real answers (item 102l-4): dev alone turns Buddy's chat on and caps each shop's month at the owner's $100, staging and
//      production set neither, and no environment holds the model key or the stand-in provider as a var;
//   8. every environment, and the test Worker's own config, binds the same Durable Objects, and a migration makes each one's class
//      (item 383b).
// Nothing leaves this machine: Worker fetches to the internet are refused, but for part 5's one email, which this
// script answers as Resend's API would; Miniflare's cf.json download is off, the only env file but part 5's made-up
// secrets is an empty one, and no Cloudflare or Resend account is used. It is not evidence of a deployed Worker.

// Wrangler runs a custom build in a "cwd" taken from where it was started, so start where every package script does.
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
process.env.CLOUDFLARE_CF_FETCH_ENABLED = "false";
const NO_SECRETS = fileURLToPath(new URL("./no-secrets.env", import.meta.url));
/// Resend's send endpoint (src/email-sender.ts), the one address a Worker here may reach, and only to be answered below.
const RESEND_EMAILS_URL = "https://api.resend.com/emails";
/// A made-up Resend key for part 5, shaped like none of Resend's.
const MADE_UP_RESEND_KEY = "one-origin-contract-made-up-resend-key";
let outbound = 0;
/// What part 5's Workers asked Resend's API, each request's headers and body.
const resendCalls = [];
let checked = 0;

// 1. Configuration, read by Wrangler itself, so what an environment inherits counts.
for (const env of [undefined, "dev", "staging", "prod"]) {
  const where = env ?? "top level";
  const api = unstable_readConfig({ config: "wrangler.jsonc", env }, { hideWarnings: true });
  const web = unstable_readConfig({ config: "wrangler.web.jsonc", env }, { hideWarnings: true });
  assert.equal(api.assets, undefined, `${where}: the API Worker must have no static assets, or ctx.access is lost`);
  assert.deepEqual(api.services?.find((service) => service.binding === "WEB"), { binding: "WEB", service: web.name },
    `${where}: WEB must name this environment's pages Worker`);
  assert.equal(web.assets?.binding, "ASSETS", where);
  assert.equal(web.assets?.run_worker_first, true, `${where}: the page headers are set in src/pages.ts`);
  // Only the front door has a host: the pages Worker is reached through WEB and nothing else.
  assert.deepEqual(web.routes ?? [], [], `${where}: the pages Worker must have no route of its own`);
  assert.equal(web.workers_dev, false, where);
  // The links the API mints (approval pages, LINE webhooks) must point at the host that serves both.
  for (const route of api.routes ?? []) {
    const host = typeof route === "string" ? route : route.pattern;
    assert.equal(api.vars?.WEB_ORIGIN, `https://${host}`, `${where}: WEB_ORIGIN must be the front door's host`);
    assert.equal(api.vars?.PUBLIC_API_ORIGIN, `https://${host}`, `${where}: PUBLIC_API_ORIGIN must be the front door's host`);
    // A host without an Access audience would deny every operator route: the admin gate needs both credentials.
    assert.match(String(api.vars?.ADMIN_ACCESS_AUD ?? ""), /^[0-9a-f]{64}$/, `${where}: ADMIN_ACCESS_AUD must be the Access application's audience`);
  }
  // The owners' morning brief on LINE (src/owner-line.ts): 08:00 in Bangkok and the 08:30 retry, in every environment, as
  // one trigger, since the Workers Free plan allows five in the whole account. The flag, not the trigger, keeps it silent
  // until the owner turns it on.
  assert.deepEqual(api.triggers?.crons, ["0,30 1 * * *"], `${where}: the morning brief's cron trigger`);
  assert.equal(api.vars?.OWNER_LINE, undefined, `${where}: owner messages on LINE stay off until the owner says so`);
  // Stripe payment links (src/stripe-payments.ts): the switch's default stays unset until the owner says so, and Stripe's
  // two keys are Wrangler secrets, never vars a config file would show.
  assert.equal(api.vars?.STRIPE_PAYMENTS, undefined, `${where}: Stripe payment links stay off until the owner says so`);
  assert.equal(api.vars?.REPORTS_ENABLED, undefined, `${where}: problem reports stay off until the owner says so`);
  for (const secret of ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"]) {
    assert.equal(api.vars?.[secret], undefined, `${where}: ${secret} is a Wrangler secret, never a var`);
  }
  checked++;
}
// 6. Webhook addresses (item 109, src/hooks.ts), turned on in dev only by the owner's decision of 3 Dec 2026 (item 192; the lead
// asked "turn on webhooks?" and the owner answered "Yes, dev first"). `hooksEnabled` in src/hooks.ts, not `featureFlags`, reads the
// switch, and it takes exactly the string "1" as on ("on" or "true" would leave every address closed without a word), and only
// while RELAY_ENABLED is "1" too, since a delivery reaches a Mac only through its relay object. So dev's block sets both: the relay
// has been on there since 27 Nov 2026 (item 78d), and this check holds it, so a later change to the relay cannot quietly close the
// addresses. The value is compared as a string: a bare JSON 1 would reach the Worker as a number and read as off. Staging and
// production leave HOOKS_ENABLED unset, so there every /v1/inbound/hook/<id> answers what a path that does not exist answers until
// the owner turns webhooks on there, which is then a change to this check too.
for (const env of [undefined, "dev", "staging", "prod"]) {
  const where = env ?? "top level";
  const vars = unstable_readConfig({ config: "wrangler.jsonc", env }, { hideWarnings: true }).vars ?? {};
  if (env === "dev") {
    assert.equal(vars.HOOKS_ENABLED, "1", `${where}: webhook addresses are on in dev, and only the string "1" turns them on`);
    assert.equal(vars.RELAY_ENABLED, "1", `${where}: HOOKS_ENABLED opens nothing without the relay, so RELAY_ENABLED must be "1" beside it`);
  } else {
    assert.equal(vars.HOOKS_ENABLED, undefined, `${where}: HOOKS_ENABLED stays unset until the owner turns webhooks on here`);
  }
  checked++;
}

// 7. Real answers (item 102l-4; src/chat.ts, src/model-gateway.ts), the owner's decision of 3 Dec 2026, in dev only. Dev's block
// turns Buddy's chat on with BUDDY_CHAT exactly "1", the one value the API reads as on (featureFlags in src/index.ts: "on", as
// EMAIL_SIGN_IN is written, would leave the chat off without a word), and caps each shop's month at 350000 satang, the owner's
// $100 at the default rate of 3500 satang a dollar. The rate stays unset, since the cap is $100 only at that rate (test/model-
// price.test.ts pins the default). Staging and production set none of the three: there the chat stays off and the gateway keeps
// its defaults until the owner says, which is then a change to this check too. The key is a Wrangler secret and never a var, in
// any environment, and MODEL_PROVIDER is set in none, so no deployed Worker answers from the stand-in, which is for local runs.
const OWNERS_CAP_SATANG = 100 * 3500;
for (const env of [undefined, "dev", "staging", "prod"]) {
  const where = env ?? "top level";
  const vars = unstable_readConfig({ config: "wrangler.jsonc", env }, { hideWarnings: true }).vars ?? {};
  if (env === "dev") {
    assert.equal(vars.BUDDY_CHAT, "1", `${where}: Manut's chat is on in dev, and only "1" turns it on`);
    // As the gateway reads it, a whole number of satang written in quotes or bare, so compare the digits, not the type.
    assert.equal(String(vars.MODEL_DEFAULT_CAP_SATANG), String(OWNERS_CAP_SATANG), `${where}: each shop's monthly cap is $100 at 3500 satang a dollar`);
    assert.equal(vars.MODEL_SATANG_PER_USD, undefined, `${where}: the rate stays unset, so the cap is $100 at the default 3500 satang a dollar`);
  } else {
    for (const name of ["BUDDY_CHAT", "MODEL_DEFAULT_CAP_SATANG", "MODEL_SATANG_PER_USD"]) {
      assert.equal(vars[name], undefined, `${where}: ${name} stays unset until the owner turns real answers on here`);
    }
  }
  // Jobs asked for in the chat (item 383a; src/chat-jobs.ts) are a second model call for one press of Send, which the owner has
  // turned on nowhere, dev included. The operator's `chatJobs` switch turns them on without a deploy.
  assert.equal(vars.CHAT_JOBS, undefined, `${where}: CHAT_JOBS stays unset until the owner turns jobs asked for in the chat on here`);
  for (const name of ["ANTHROPIC_API_KEY", "MODEL_PROVIDER"]) {
    assert.equal(vars[name], undefined, `${where}: ${name} is never a var (the key is a Wrangler secret, the stand-in is for local runs)`);
  }
  checked++;
}

// The owner's choice of host for dev (docs/decisions.md): the API Worker owns dev.manut.xyz as its custom domain.
const dev = unstable_readConfig({ config: "wrangler.jsonc", env: "dev" }, { hideWarnings: true });
assert.deepEqual(dev.routes, [{ pattern: "dev.manut.xyz", custom_domain: true }], "dev serves on dev.manut.xyz");
checked++;

// 4. The ingress limiters. A route a limiter guards fails closed with 503 `rate_limit_unavailable` when its binding is missing
// (src/index.ts, `ingressRateGate`), so an environment that lacks one answers none of that route's calls, and a namespace id
// that two limiters share would make them count in one bucket. So each environment binds every limiter the top level binds, and
// no id is used twice across the four sets and the test Worker's own (wrangler.test.json, plain JSON).
const limiterSets = [undefined, "dev", "staging", "prod"].map((env) => [env ?? "top level",
  unstable_readConfig({ config: "wrangler.jsonc", env }, { hideWarnings: true }).ratelimits ?? []]);
limiterSets.push(["wrangler.test.json",
  JSON.parse(readFileSync(new URL("../wrangler.test.json", import.meta.url), "utf8")).ratelimits ?? []]);
const topLimiters = limiterSets[0][1].map((limiter) => limiter.name).sort();
const limiterIds = new Map();
for (const [where, limiters] of limiterSets) {
  assert.deepEqual(limiters.map((limiter) => limiter.name).sort(), topLimiters, `${where}: binds the limiters the top level binds`);
  for (const { name, namespace_id: id } of limiters) {
    assert.equal(limiterIds.get(id), undefined, `${where}: ${name}'s namespace id ${id} is already ${limiterIds.get(id)}'s`);
    limiterIds.set(id, `${name} in ${where}`);
  }
  // Buddy's chat counts 60 calls a minute per source address, as docs/pilot-api.md, "Chat", says.
  assert.deepEqual(limiters.find((limiter) => limiter.name === "CHAT_LIMITER")?.simple, { limit: 60, period: 60 },
    `${where}: CHAT_LIMITER is bound at 60 a minute`);
  // Stripe's webhook counts 300 deliveries a minute per source address, as LINE's and Linear's do.
  assert.deepEqual(limiters.find((limiter) => limiter.name === "STRIPE_INBOUND_LIMITER")?.simple, { limit: 300, period: 60 },
    `${where}: STRIPE_INBOUND_LIMITER is bound at 300 a minute`);
  // Reports to the Manut team count 5 requests a minute per source group, before reading the body or switch.
  assert.deepEqual(limiters.find((limiter) => limiter.name === "REPORT_LIMITER")?.simple, { limit: 5, period: 60 },
    `${where}: REPORT_LIMITER is bound at 5 a minute`);
  checked++;
}

// 8. The Durable Objects. Environments inherit no binding, so one that lacks an object fails there alone, and only when a route
// first reaches for it: without JOB_RUN every job asked for in the chat would be paid for and answered `start_unconfirmed`
// (src/job-run-object.ts). So each environment and the test Worker's own config binds what the top level binds, and the
// migrations, which every environment shares, make exactly those classes.
const objectSets = [undefined, "dev", "staging", "prod"].map((env) => {
  const config = unstable_readConfig({ config: "wrangler.jsonc", env }, { hideWarnings: true });
  return [env ?? "top level", config.durable_objects.bindings, config.migrations];
});
const testWorker = JSON.parse(readFileSync(new URL("../wrangler.test.json", import.meta.url), "utf8"));
objectSets.push(["wrangler.test.json", testWorker.durable_objects.bindings, testWorker.migrations]);
const classesByName = (bindings) => Object.fromEntries(bindings.map(({ name, class_name }) => [name, class_name]));
const topObjects = classesByName(objectSets[0][1]);
for (const [where, bindings, migrations] of objectSets) {
  assert.deepEqual(classesByName(bindings), topObjects, `${where}: binds the objects the top level binds`);
  assert.deepEqual(migrations.flatMap((step) => step.new_sqlite_classes ?? []).sort(), Object.values(topObjects).sort(),
    `${where}: a migration makes each bound class, once`);
  checked++;
}

// One local registry for both Workers, so the API Worker's WEB binding finds the pages Worker the way the
// deployed binding finds the deployed one.
const REGISTRY = mkdtempSync(join(tmpdir(), "manut-one-origin-"));

async function start(config, envFile = NO_SECRETS) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${config} did not start within 60 seconds`)), 60_000);
  });
  let worker;
  try {
    worker = await Promise.race([unstable_startWorker({
      config,
      env: "dev",
      envFiles: [envFile],
      sendMetrics: false,
      dev: {
        remote: false,
        persist: false,
        watch: false,
        liveReload: false,
        inspector: false,
        logLevel: "error",
        registry: REGISTRY,
        server: { hostname: "127.0.0.1", port: 0 },
        outboundService: async (request) => {
          // A sign-in email (part 5) is answered as Resend answers a send it took, and kept; anything else is refused.
          if (request.method === "POST" && request.url === RESEND_EMAILS_URL) {
            resendCalls.push({ headers: Object.fromEntries(request.headers), body: await request.json() });
            return Response.json({ id: "one-origin-contract-email" });
          }
          outbound++;
          return new Response("fixture_outbound_forbidden", { status: 503 });
        },
      },
    }), late]);
    await Promise.race([worker.ready, late]);
    return worker;
  } catch (error) {
    await worker?.dispose();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// What a browser sends when a person opens a link, and what an older one sends: nothing.
const NAVIGATIONS = [{ "sec-fetch-mode": "navigate", accept: "text/html" }, {}];

/// A page as an owner or an operator gets it: the app's one page, with headers that keep it out of every frame
/// (so no other site can trick an owner into pressing Approve) and the token in its path out of every Referer, and a
/// script policy of its own that runs only this origin's scripts (app-policy.ts): the brand's fonts from Google's two
/// hosts on every page but the join page, which names no other origin at all.
async function assertPage(response, label, join = false) {
  assert.equal(response.status, 200, label);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html/, label);
  assert.equal(response.headers.get("x-frame-options"), "DENY", label);
  const policy = response.headers.get("content-security-policy") ?? "";
  assert.match(policy, /^default-src 'self'; script-src 'self';/, label);
  assert.match(policy, /frame-ancestors 'none'$/, label);
  assert.doesNotMatch(policy, /'unsafe-eval'|script-src [^;]*'unsafe-inline'/, label);
  if (join) assert.doesNotMatch(policy, /https?:/, `${label} names no other origin`);
  else assert.match(policy, /style-src 'self' 'unsafe-inline' https:\/\/fonts\.googleapis\.com;/, label);
  assert.equal(response.headers.get("referrer-policy"), "no-referrer", label);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff", label);
  const html = await response.text();
  assert.match(html, /<div id="root"><\/div>/, label);
  return html;
}

const pages = await start("wrangler.web.jsonc");
let api;
try {
  // 2. The pages Worker on its own.
  const pagesBase = await pages.url;
  let home = "";
  // `/paid` is where Stripe sends an owner back after paying (docs/pilot-api.md, "Stripe payment links"): a page of the
  // app like the others, served whether or not Stripe payments are on.
  for (const path of ["/approve/tok_123", "/delete/tok_123", "/join/inv_123", "/receipt/tok_123", "/open/tok_123", "/open/chat/ws_1/cht-0a1b2c3d4-xyz-0a1b2c3d", "/paid", "/ops", "/", "/no-such-page"]) {
    for (const headers of NAVIGATIONS) {
      const html = await assertPage(await pages.fetch(new URL(path, pagesBase), { headers }), `pages ${path}`,
        path.startsWith("/join/"));
      if (path === "/") home = html;
      // The built page names nothing on another origin, so the join page, whose path carries an invite token, asks no
      // other origin for anything (the brand's fonts are linked by the app on the other pages, docs/people.md).
      assert.doesNotMatch(html, /(?:href|src)="(?:https?:)?\/\//, `pages ${path} links nothing on another origin`);
    }
    checked++;
  }
  // The pages the owner's two kinds of link open each name one thing to decide, the page an invite link opens carries the
  // invite's token in its path, and a shared chat's page carries its link's key (gap-share-chat), so none of them is ever stored.
  // A payment's receipt and the hand-off to the app, a chat link's included, are held to the same (item 331c).
  for (const path of ["/approve/tok_123", "/delete/tok_123", "/join/inv_123", "/shared/key_123", "/receipt/tok_123", "/open/tok_123",
    "/open/chat/ws_1/cht-0a1b2c3d4-xyz-0a1b2c3d"]) {
    const linked = await pages.fetch(new URL(path, pagesBase), { headers: NAVIGATIONS[0] });
    assert.equal(linked.headers.get("cache-control"), "no-store", `${path} is never stored`);
    await linked.arrayBuffer();
  }
  // The owner's web app is a page of its own, at /app/, with its manifest, its service worker and a policy that runs
  // only this origin's scripts (docs/web-app.md).
  for (const headers of NAVIGATIONS) {
    const app = await pages.fetch(new URL("/app/", pagesBase), { headers });
    assert.equal(app.status, 200, "pages /app/");
    assert.match(app.headers.get("content-type") ?? "", /^text\/html/, "pages /app/");
    assert.match(app.headers.get("content-security-policy") ?? "", /^default-src 'self'; script-src 'self';/, "pages /app/");
    assert.match(app.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'$/, "pages /app/");
    assert.equal(app.headers.get("x-frame-options"), "DENY", "pages /app/");
    const html = await app.text();
    assert.match(html, /<div id="root"><\/div>/, "pages /app/");
    assert.match(html, /<link rel="manifest" href="\/app\/manifest\.webmanifest">/, "the app names its manifest");
    assert.doesNotMatch(html, /(?:href|src)="(?:https?:)?\/\//, "pages /app/ links nothing on another origin");
  }
  const worker = await pages.fetch(new URL("/app/sw.js", pagesBase));
  assert.equal(worker.status, 200, "the app's service worker is served");
  assert.match(worker.headers.get("content-type") ?? "", /javascript/, "the app's service worker is JavaScript");
  assert.doesNotMatch(await worker.text(), /^\s*(import|export)\b/m, "the app's service worker is a classic script");
  const manifest = await pages.fetch(new URL("/app/manifest.webmanifest", pagesBase));
  assert.equal(manifest.status, 200, "the app's manifest is served");
  assert.equal((await manifest.json()).scope, "/app/", "the app's manifest keeps to /app/");
  checked += 3;

  const script = /<script[^>]+src="(\/assets\/[^"]+\.js)"/.exec(home)?.[1];
  assert.ok(script, "index.html names its script");
  const js = await pages.fetch(new URL(script, pagesBase));
  assert.equal(js.status, 200);
  assert.match(js.headers.get("content-type") ?? "", /javascript/);
  await js.arrayBuffer();
  checked += 2;

  // 3. The API Worker, the front door, beside it: its WEB binding finds the pages Worker through Wrangler's
  // local registry, as the deployed binding finds the deployed one.
  api = await start("wrangler.jsonc");
  const base = await api.url;
  for (const headers of NAVIGATIONS) await assertPage(await api.fetch(new URL("/approve/tok_123", base), { headers }), "front door /approve");
  const health = await api.fetch(new URL("/v1/health", base), { headers: NAVIGATIONS[0] });
  assert.equal(health.status, 200);
  assert.equal((await health.json()).service, "manut-api");
  const missing = await api.fetch(new URL("/v1/no-such-route", base), { headers: NAVIGATIONS[0] });
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: "not_found" });
  const admin = await api.fetch(new URL("/v1/admin/pilot/shops", base), { headers: NAVIGATIONS[0] });
  assert.equal(admin.status, 403);
  assert.deepEqual(await admin.json(), { error: "forbidden" });
  const relay = await api.fetch(new URL("/relay/v1/hosts/probe/phone", base), { headers: NAVIGATIONS[0] });
  assert.match(relay.headers.get("content-type") ?? "", /^application\/json/);
  await relay.json();
  checked += 5;
  // The two Workers below are this one's name again, so it leaves the registry first.
  await api.dispose();
  api = undefined;

  // 5. Turning on (docs/turning-on.md, "Turning on for Cohort A"). Both Workers get a made-up link secret and a made-up
  // Resend key, as dev holds a real link secret and will hold a real key, so neither secret is ever what keeps sign-in off.
  // The committed dev block answers email_not_configured and sends nothing; the same block with the page's dev lines added,
  // and nothing else, sends the code: one request to Resend's API, which the outbound service above answers as Resend
  // would, so nothing leaves this machine.
  const secrets = join(REGISTRY, "made-up-secrets.env");
  writeFileSync(secrets, "APPROVAL_LINK_SECRET=one-origin-contract-made-up-0123456789abcdef\n" +
    `RESEND_API_KEY=${MADE_UP_RESEND_KEY}\n`);
  const askForCode = async (worker) => {
    const response = await worker.fetch(new URL("/v1/auth/email/code", await worker.url), { method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "2001:db8:5:1::1" },
      body: JSON.stringify({ email: "owner@example.org" }) });
    return { status: response.status, body: await response.json() };
  };
  /// Waits for Resend's API to have been asked `count` times, as the auth object sends after it answers, and a moment more,
  /// so a second request (one the sender must never make) would be counted too.
  const resendAsked = async (count) => {
    const deadline = Date.now() + 15_000;
    while (resendCalls.length < count && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
    await new Promise((resolve) => setTimeout(resolve, 500));
    return resendCalls.length;
  };
  const committed = await start("wrangler.jsonc", secrets);
  try {
    assert.deepEqual(await askForCode(committed), { status: 400, body: { error: "email_not_configured" } },
      "the committed dev block keeps email sign-in off");
    assert.equal(await resendAsked(0), 0, "the committed dev block sends nothing to Resend");
  } finally {
    await committed.dispose();
  }
  const blocks = turnOnBlocks(fileURLToPath(new URL("../../../docs/turning-on.md", import.meta.url)));
  assert.deepEqual(blocks.map((block) => block.what), ["email sign-in", "models"], "docs/turning-on.md names its dev lines");
  // The page's "models" lines are what dev already holds (part 7), so a line the page gives must be the one the config sets: a page
  // that named one cap while the config set another would tell the owner a wrong figure. An input still left to the owner is an
  // angle-bracketed placeholder on the page, and has nothing committed to compare with.
  for (const [name, value] of Object.entries(blocks.find((block) => block.what === "models").lines.vars ?? {})) {
    if (typeof value === "string" && /^<.+>$/.test(value)) continue;
    assert.equal(String(dev.vars?.[name]), String(value), `docs/turning-on.md's models line ${name} is what dev's block sets`);
  }
  const raw = experimental_readRawConfig({ config: "wrangler.jsonc" }).rawConfig;
  const turnedOn = join(REGISTRY, "wrangler.turned-on.json");
  writeFileSync(turnedOn, JSON.stringify(withTurnOn({ ...raw, main: fileURLToPath(new URL("../src/index.ts", import.meta.url)) },
    blocks)));
  const turned = await start(turnedOn, secrets);
  try {
    assert.deepEqual(await askForCode(turned), { status: 200, body: { sent: true, expiresIn: 600, resendIn: 60 } },
      "the dev lines of docs/turning-on.md turn email sign-in on");
    assert.equal(await resendAsked(1), 1, "the code goes to Resend's API once");
    const [{ headers, body }] = resendCalls;
    assert.equal(headers.authorization, `Bearer ${MADE_UP_RESEND_KEY}`, "with the key from the secret");
    assert.match(headers["idempotency-key"] ?? "", /^sign-in-code\/[0-9a-f-]{36}$/, "under the code's idempotency key");
    assert.equal(headers["user-agent"], "manut-api", "with the User-Agent Resend requires");
    assert.deepEqual({ from: body.from, to: body.to, subject: body.subject },
      { from: `${SAMPLES.EMAIL_FROM_NAME} <${SAMPLES.EMAIL_FROM_ADDRESS}>`, to: ["owner@example.org"],
        subject: "Your Manut AI sign-in code" }, "from the page's sender, to the address asked for");
    assert.match(body.text, /sign-in code is \d{6}\./, "with the code in the body");
  } finally {
    await turned.dispose();
  }
  checked += 3;

  assert.equal(outbound, 0);
  console.log(`PASS ${checked} one-origin contracts; outbound calls 0 (one sign-in email answered as Resend would); ` +
    "deployed Workers NOT VERIFIED");
} finally {
  await api?.dispose();
  await pages.dispose();
  rmSync(REGISTRY, { recursive: true, force: true });
}
