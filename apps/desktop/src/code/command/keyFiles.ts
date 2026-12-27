// The files whose names say they hold keys, which an agent is never let read (the owner, 6 Dec 2026, item 309b).
// Its own file so the list is read in one place, as `protected.ts` keeps the files a change to which always asks.
//
// A read puts the file's text in the agent's context, and so in what its provider has seen: no later ask can take a key
// back from there. So a read of one of these is refused, inside the project as well as outside, and nobody is asked to
// let it through. The names are matched by name alone and never by what the file holds, since a tool's read is answered
// before anything reads the file, and whatever its letter case, as macOS's disk compares names.
import { fold } from "./protected";
import { parts, resolve } from "./paths";
import { type Where } from "./types";

/** Files that hold a key or a sign-in by what they are for: environment files, Wrangler's local secrets, the package
 *  registries' and other tools' sign-ins, and the agents' own sign-in files. */
const KEY_FILES = new Set([
  ".env", ".envrc", ".dev.vars", ".netrc", "_netrc", ".npmrc", ".pypirc", ".git-credentials", ".pgpass", ".htpasswd", ".credentials.json",
  "credentials.json", "secrets.json", "secrets.yaml", "secrets.yml", "secrets.toml", ".secrets", "id_rsa", "id_dsa", "id_ecdsa",
  "id_ed25519", "id_ecdsa_sk", "id_ed25519_sk", "terraform.tfstate", "terraform.tfstate.backup",
]);

/** Names of the same kinds by their shape: an environment file with any ending but one that says it is a sample
 *  (`.env.local`, `prod.env`, `.dev.vars.staging`), and private keys and key stores by their extension. */
const KEY_NAMES = [
  /^\.env\.(?!(?:example|sample|template|dist|defaults)$)/,
  /.\.env$/,
  /^\.dev\.vars\./,
  /\.(?:pem|key|p8|p12|pfx|ppk|jks|keystore|kdbx|tfstate)$/,
  /^client_secret.*\.json$/,
  /^service[-_]?account.*\.json$/,
];

/** Folders every file of which is a key or what guards one: ssh's and GnuPG's. */
const KEY_DIRS = new Set([".ssh", ".gnupg"]);

/** Files that hold a key only in the folder their tool keeps them in: a cloud sign-in, a cluster's sign-in, Docker's
 *  registry sign-ins, GitHub's CLI sign-in and Codex's. Elsewhere the same name is an everyday file. */
const KEY_IN: readonly (readonly [string, string])[] = [
  [".aws", "credentials"],
  [".kube", "config"],
  [".docker", "config.json"],
  ["gh", "hosts.yml"],
  [".codex", "auth.json"],
  ["gcloud", "application_default_credentials.json"],
  ["gcloud", "credentials.db"],
];

/** Whether `written`, a path as an agent wrote it, names a file that looks like it holds keys. Read after `.` and `..` are
 *  taken out, and the name as written too, so neither spelling hides one. */
export function keyFile(written: string, where: Pick<Where, "cwd" | "home">): boolean {
  const abs = resolve(written, where.cwd, where.home);
  const list = parts(abs ?? written).list.map(fold);
  const raw = written.split(/[\\/]+/).filter(Boolean).map(fold);
  return keyList(list) || keyList(raw);
}

function keyList(list: readonly string[]): boolean {
  const name = list[list.length - 1] ?? "";
  if (!name) return false;
  if (list.some((x) => KEY_DIRS.has(x))) return true;
  if (KEY_FILES.has(name) || KEY_NAMES.some((re) => re.test(name))) return true;
  const dir = list[list.length - 2];
  return KEY_IN.some(([d, f]) => dir === d && name === f);
}

/** Whether a command's line names a file that looks like it holds keys (`cat .env`, `source .dev.vars`,
 *  `--env-file=.env.local`). The line is cut at every space, quote and shell sign rather than read as a shell reads it,
 *  so a name a shell would join from quoted pieces (`.e"n"v`) is still seen and a name after `=` or inside `$(<...)` is a
 *  word of its own. A name the shell only makes as it runs (a variable, a wildcard that does not start with the name) is not seen here: such a line is
 *  still read by `readCommand` as it always was, and this only ever adds a refusal to it. */
export function namesKeyFile(line: string, where: Pick<Where, "cwd" | "home">): boolean {
  return line
    .replace(/["'`\\]/g, "")
    .split(/[\s;|&<>(){}=,$]+/)
    // a wildcard is read with its signs taken out too, so `.env*` reads as the `.env` it matches first
    .some((w) => w !== "" && (keyFile(w, where) || keyFile(w.replace(/[*?[\]]/g, ""), where)));
}

/** Keychain-reading tools and APIs that could extract secrets stored under `xyz.manut.*` (security requirement S4). */
const KEYCHAIN_READ_HINT =
  /(?:^|[\s;|&()/'"])(?:security|secret-tool|kwallet-query|keychain|keyring|keytar)(?:$|[\s;|&()'"./-])|find-(?:generic|internet)-password|dump-keychain|seckeychain|secitemcopymatching|get_password/i;
const DUMP_KEYCHAIN = /\bsecurity\b[^;\n|&]*\bdump-keychain\b/i;

/** Whether a command attempts to read any `xyz.manut.*` keychain service (S4). Strips quotes and backslash escapes
 *  before inspecting so `"xyz."manut.desktop.ai` or `xyz\.manut.desktop.ai` cannot slip past. Ordinary repo searches
 *  (such as `grep xyz.manut.desktop`) do not invoke keychain tools and remain allowed. */
export function readsManutKeychain(line: string): boolean {
  const plain = line.replace(/["'`\\]/g, "").toLowerCase();
  if (DUMP_KEYCHAIN.test(plain)) return true;
  const namesManutService = /(?:^|[^a-z0-9_])xyz\.manut(?:\.[a-z0-9._*-]*|\*)/.test(plain);
  return namesManutService && KEYCHAIN_READ_HINT.test(plain);
}
