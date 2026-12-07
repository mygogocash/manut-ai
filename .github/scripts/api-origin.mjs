// The API address a desktop build carries (items 305 and 305b), checked before the build so a wrong one fails the run
// and never reaches a person's machine. The owner decided on 6 Dec 2026 (docs/decisions/2026-12-06-owner-answers.md):
// a release carries the production API's address and a nightly the dev one's. A release that carried the dev address
// would sign people into the dev API, where work in progress runs and data is not kept, so a release refuses any
// address that is or looks like a development or staging one, and the nightly's own address whatever it is.
//
// Used by the workflows:
//   node api-origin.mjs release   reads MANUT_API_ORIGIN and MANUT_NIGHTLY_API_ORIGIN from the environment
//   node api-origin.mjs nightly   reads MANUT_API_ORIGIN
// It prints `origin=<the checked origin>` (empty when the build carries none) and exits 1 with the reason otherwise.
// An address is public, so printing it is safe; it is a repository variable, never a secret.
import { fileURLToPath } from "node:url";

/** The dev API's host: `env.dev.routes` in apps/api/wrangler.jsonc, which a test keeps in step with this list. */
export const DEV_API_HOSTS = Object.freeze(["dev.manut.xyz"]);

/** The most an origin may be, in characters. A real one is a scheme and a host; anything longer is a mistake. */
export const MAX_ORIGIN_LENGTH = 253 + "https://".length + ":65535".length;

/** A host label that marks a development, staging or preview deployment, wherever it sits in the host. */
const NOT_PRODUCTION_LABEL = /^(dev|develop|development|staging|stage|preview|test|local|localhost)$|-(dev|staging|preview)$/;

/**
 * Checks one build's address. `channel` is "release" or "nightly". An empty or unset address is accepted as no address:
 * the build then opens on Practice as before (apps/desktop/src/runtime/setting.ts, `builtInOrigin`), which is what the
 * owner has today, with both variables unset. Anything set must be a bare https origin, read as the app reads a typed
 * one (`parseOrigin`), except that no loopback address is taken: a machine's own address in a shipped build is always a
 * mistake. A release refuses the dev host, any host with a development label, a workers.dev host (production has its own
 * domain; `workers_dev` is off), and the nightly's address.
 * @returns {{ ok: true, origin: string } | { ok: false, reason: string }}
 */
export function checkBuildOrigin(channel, raw, nightlyRaw = "") {
  if (channel !== "release" && channel !== "nightly") return { ok: false, reason: `unknown channel: ${channel}` };
  const value = (raw ?? "").trim();
  if (!value) return { ok: true, origin: "" };
  if (value.length > MAX_ORIGIN_LENGTH) return { ok: false, reason: "the address is too long to be an origin" };
  const parsed = parse(value);
  if (!parsed.ok) return parsed;
  if (channel === "nightly") return parsed;
  // `parsed.origin` is already without a terminal dot, so the host and the nightly comparison below are too.
  const host = new URL(parsed.origin).hostname;
  if (DEV_API_HOSTS.includes(host)) return { ok: false, reason: `a release must not carry the dev API (${host})` };
  if (host.endsWith(".workers.dev")) return { ok: false, reason: `a release must not carry a workers.dev address (${host})` };
  if (host.split(".").some((label) => NOT_PRODUCTION_LABEL.test(label))) {
    return { ok: false, reason: `a release must not carry a development or staging address (${host})` };
  }
  const nightly = (nightlyRaw ?? "").trim() ? parse((nightlyRaw ?? "").trim()) : null;
  // A nightly address that does not parse cannot match a parsed one, so only a readable one is compared.
  if (nightly?.ok && nightly.origin === parsed.origin) {
    return { ok: false, reason: "a release must not carry the nightly's address (MANUT_NIGHTLY_API_ORIGIN)" };
  }
  return parsed;
}

/** A bare https origin, in the shape `parseOrigin` in apps/desktop/src/runtime/setting.ts accepts, without loopback. */
function parse(value) {
  // The workflows hand the original text to Vite, and the app's `parseOrigin` adds `https://` to any text without `://`.
  // `new URL` would accept `https:host` and `https:/host` as https, so the check requires the explicit form the app reads.
  if (!/^https:\/\//i.test(value)) return { ok: false, reason: "the address must start with https://" };
  let url;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, reason: "the address is not a URL" };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "the address must start with https://" };
  if (!url.hostname) return { ok: false, reason: "the address has no host" };
  // A user name before the host makes an address read as one place and go to another.
  if (url.username || url.password) return { ok: false, reason: "the address must not carry a user name or password" };
  // The app adds `/v1/...` itself, so a path, a query or a fragment would send its requests elsewhere.
  if (url.pathname !== "/" || url.search || url.hash || value.endsWith("?") || value.endsWith("#")) {
    return { ok: false, reason: "the address must be an origin, with no path, query or fragment" };
  }
  // A terminal dot names the same DNS host (`edge.example.net.`), so drop it before any comparison; otherwise the dotted
  // spelling of the dev host, a workers.dev host or the nightly's address would slip past every release check.
  const host = url.hostname.replace(/\.+$/, "");
  const port = url.port ? `:${url.port}` : "";
  // `URL` writes an IPv4-mapped IPv6 address in hex (`[::ffff:127.0.0.1]` becomes `[::ffff:7f00:1]`), so the 127.0.0.0/8
  // range and 0.0.0.0 are matched in that form too, along with the unspecified address `[::]`.
  const mappedLoopback = /^\[::ffff:(7f[0-9a-f]{2}|0):[0-9a-f]{1,4}\]$/.test(host);
  if (
    host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || host === "[::]" ||
    /^127\./.test(host) || host === "0.0.0.0" || mappedLoopback
  ) {
    return { ok: false, reason: "a shipped build must not carry a loopback address" };
  }
  return { ok: true, origin: `${url.protocol}//${host}${port}` };
}

function main(argv, env) {
  const [channel] = argv;
  const result = checkBuildOrigin(channel, env.MANUT_API_ORIGIN, env.MANUT_NIGHTLY_API_ORIGIN);
  if (!result.ok) throw new Error(result.reason);
  return `origin=${result.origin}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    console.log(main(process.argv.slice(2), process.env));
  } catch (error) {
    console.error(`::error::MANUT_API_ORIGIN: ${error.message}. docs/releasing.md, "The API address a build carries".`);
    process.exit(1);
  }
}
