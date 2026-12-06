#!/usr/bin/env node
// The differential check of the core's masker against the package (item 205). Texts generated from the shared table's
// rows (broken, joined, framed, and sown with the characters JavaScript's and Rust's regular expressions read
// differently) go through the package, bundled by Vite, and through mask.rs, by its ignored test
// `differential_with_the_package`; every answer is compared: maskSecrets, and showCommand's text and two notes. It prints
// counts, and each difference with key-shaped runs collapsed to their length, so no generated key is shown. Exits 1 on any
// difference. Run it after changing a pattern that the table may not cover, above all one that can match a character outside the BMP (mask.rs `Pattern::wide`).
//   CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target-<item>" node apps/desktop/scripts/check-mask-differential.mjs [count] [seed]
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(desktop, "../..");
const [count = 20000, seed = 205] = process.argv.slice(2).map(Number);
const dir = mkdtempSync(join(tmpdir(), "item205-differential-"));
// The generated texts are made up, but keys in shape all the same, so none is left behind, whichever way the run ends.
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
await build({ configFile: false, logLevel: "silent", build: { outDir: dir, emptyOutDir: false, minify: false, lib: { entry: join(repo, "packages/mask-secrets/src/index.ts"), formats: ["es"], fileName: () => "mask.mjs" } } });
const m = await import(pathToFileURL(join(dir, "mask.mjs")).href);
const table = JSON.parse(readFileSync(join(repo, "packages/mask-secrets/test/secrets.cases.json"), "utf8"));

// A seeded generator (mulberry32), so a run can be repeated by its seed.
let s = seed >>> 0;
const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
// Every character outside printable ASCII is built from its code point, so none sits in this file unseen.
const u = (...n) => String.fromCodePoint(...n);
const [LS, PS, NEL, BOM, NBSP, IDEO, ZWSP, LONG_S, KELVIN, SMILE] = [0x2028, 0x2029, 0x85, 0xfeff, 0xa0, 0x3000, 0x200b, 0x17f, 0x212a, 0x1f600].map((n) => u(n));
const THAI = u(0xe44, 0xe17, 0xe22);
const lineEnds = ["\n", "\r\n", "\r", LS, PS, NEL];
const blanks = [" ", "\t", NBSP, BOM, NEL, LS, IDEO, ZWSP];
const tricky = [...lineEnds, ...blanks, LONG_S, KELVIN, u(0x130), u(0x131), SMILE, THAI, "\\", "\"", "'", "=", ":", "#", "$", "`", "|", ";", "&", "(", ")", "{", "}", "[", "]", "<", ">", "*", "?", u(0x202e), u(0), `${u(27)}[31m`, `${u(27)}]8;;`, "/", "@", ",", "-", "_", "."];
const alnum = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const body = (n) => Array.from({ length: n }, () => pick(alnum)).join("");
const hex = (n) => Array.from({ length: n }, () => pick("0123456789abcdef")).join("");
const families = [
  () => `ghp_${body(36)}`, () => `glpat-${body(20)}`, () => `github_pat_${body(40)}`, () => `sk-ant-api03-${body(40)}`, () => `sk-${body(int(8, 50))}`,
  () => `xoxb-${body(24)}`, () => `AKIA${body(16).toUpperCase()}`, () => `sk_live_${body(24)}`, () => `whsec_${body(32)}`, () => `AIza${body(35)}`,
  () => `npm_${body(36)}`, () => `hf_${body(34)}`, () => `eyJ${body(20)}.eyJ${body(20)}.${body(20)}`, () => `shpat_${hex(32)}`, () => `dop_v1_${hex(64)}`,
  () => `SG.${body(22)}.${body(43)}`, () => `123456789:AA${body(33)}`, () => `xai-${body(70)}`, () => `AGE-SECRET-KEY-1${body(58).toUpperCase()}`,
];
const names = ["password", "PASSWORD", "Password", `pa${LONG_S}sword`, `pa${KELVIN}ss`, "token", "TOKEN", `to${KELVIN}en`, "secret", "SECRET_KEY", "api_key", "API-KEY", "db_pass", "MYSQL_PWD", "credentials", "auth_key", "app_key", "passphrase"];
const values = () => pick([body(int(3, 30)), `${body(6)}${pick([SMILE, THAI, BOM, NEL, LS, LONG_S])}${body(6)}`, SMILE.repeat(int(4, 12)), `${body(5)}\\${pick(lineEnds)}${body(5)}`, "${DB_PASSWORD}", "none", pick(families)()]);
const frames = [
  (n, v) => `${n}=${v}`, (n, v) => `${n} = ${v}`, (n, v) => `${n}: ${v}`, (n, v) => `"${n}": "${v}"`, (n, v) => `${n}='${v}'`, (n, v) => `  - ${n}: ${v}  # note`,
  (n, v) => `export ${n.toUpperCase()}=${v}`, (n, v) => `--${n} ${v}`, (_n, v) => `Authorization: Bearer ${v}`, (_n, v) => `postgres://u:${v}@h/db`,
  (_n, v) => `curl -u u:${v} https://x`, (_n, v) => `mysql -p${v} db`, (_n, v) => `login h password ${v}`, (_n, v) => `Cookie: s=${v}`, (_n, v) => `X-Api-Key: ${v}`,
];
const seeds = [...table.cases.map((r) => r[0]), ...table.command.map((r) => r[0])];
const insert = (t, k) => { const x = Array.from(t); for (let i = 0; i < k; i++) x.splice(int(0, x.length), 0, pick(tricky)); return x.join(""); };
const framed = () => Array.from({ length: int(1, 3) }, () => pick(frames)(pick(names), values())).join(pick(lineEnds));
const strategies = [
  () => insert(pick(seeds), int(1, 3)),
  () => pick(seeds).replace(/\n/g, () => pick(lineEnds)),
  () => [pick(seeds), pick(seeds), pick(seeds)].slice(0, int(2, 3)).join(pick([...lineEnds, " ", "\t", ""])),
  framed,
  () => `${pick(["", "x", THAI, SMILE, "build-", NBSP, BOM])}${pick(families)()}${pick(["", " done", "\n", "\r", LS, "/", "-x", LONG_S])}`,
  () => insert(framed(), int(1, 2)),
  () => `-----BEGIN ${pick(["", "RSA ", "EC ", "OPENSSH "])}PRIVATE KEY-----${pick(lineEnds)}${body(64)}${pick(lineEnds)}${body(40)}=${pick(lineEnds)}-----END ${pick(["", "RSA "])}PRIVATE KEY-----`,
  () => `echo "${pick(frames)(pick(names), values())}"${pick([" | sh", " > f", "", " && ls"])}`,
];
const corpus = [];
const seen = new Set();
while (corpus.length < count) {
  const t = pick(strategies)();
  if (!seen.has(t)) { seen.add(t); corpus.push(t); }
}
const answers = (t) => { const c = m.showCommand(t); return [m.maskSecrets(t), c.text, c.unmasked, c.hidden]; };
const ts = corpus.map(answers);
writeFileSync(join(dir, "corpus.json"), JSON.stringify(corpus));

const cargo = spawnSync("cargo", ["test", "--locked", "--lib", "mask::tests::differential_with_the_package", "--", "--ignored", "--exact"], { cwd: join(desktop, "src-tauri"), env: { ...process.env, MASK_DIFF_DIR: dir }, encoding: "utf8" });
if (cargo.status !== 0) { console.error(cargo.stdout, cargo.stderr); process.exit(2); }
const rust = JSON.parse(readFileSync(join(dir, "rust.json"), "utf8"));

const safe = (t) => String(t).replace(/[A-Za-z0-9_+/=.-]{10,}/g, (r) => `<${r.length}>`).replace(/[^\x20-\x7e]/gu, (c) => (c === "•" ? c : `<U+${c.codePointAt(0).toString(16).toUpperCase()}>`));
const fields = ["maskSecrets", "showCommand.text", "showCommand.unmasked", "showCommand.hidden"];
let differ = 0;
corpus.forEach((input, i) => {
  const bad = fields.filter((_, k) => ts[i][k] !== rust[i][k]);
  if (!bad.length) return;
  if (++differ <= 12) for (const f of bad) { const k = fields.indexOf(f); console.log(`${f}\n  in   ${safe(input)}\n  ts   ${safe(ts[i][k])}\n  rust ${safe(rust[i][k])}`); }
});
console.log(`seed ${seed}: ${corpus.length} texts, ${differ} differ`);
process.exit(differ ? 1 : 0);
