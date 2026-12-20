// Measures what each candidate library named in docs/ux/m0/1109/references.md adds to a bundle, and scans every result for
// the two regular-expression forms the desktop's oldest web view cannot parse (docs/decisions/165-file-editor.md rows 7
// and 14; apps/desktop/src/code/bundleCompatibility.ts is the product's own check, and this uses the same two tokens).
//
// It installs the candidates by exact version into a folder OUTSIDE the repository (--work), so no manifest, lockfile or
// dependency of the repository changes, and it needs the npm registry. The numbers come from esbuild with React left
// out, which is not the app's bundler (Vite with Rolldown) and is not a start-up measurement, so they are estimates of
// the order of size and say nothing about how long a page takes to open on a phone. The kit's own controls are bundled
// the same way from this checkout so the candidates have something to be set against.
//
// Usage: node docs/ux/m0/1109/tools/measure-bundles.mjs --work <empty or reused scratch folder outside the repository>
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { constants, gzipSync } from "node:zlib";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../../../..");

// Exact versions, read from the package registry on 2026-12-14 (references.md says which is the latest and which the
// prototype used). Nothing here is a range, so a second run builds the same thing.
const PINS = {
  esbuild: "0.28.2",
  react: "19.3.1",
  "react-dom": "19.3.1",
  "react-is": "19.3.1",
  "@assistant-ui/react": "0.15.40",
  streamdown: "2.8.3",
  "@base-ui/react": "1.9.0",
  "react-aria-components": "1.23.0",
  recharts: "3.11.3",
  "react-markdown": "10.1.0",
  "remark-gfm": "4.0.1",
  "lucide-react": "1.91.0",
};
const LOOKBEHIND = ["(?<=", "(?<!"];
const INSTALL_TIMEOUT_MS = 10 * 60 * 1000; // A ceiling chosen for a slow connection, not a measured install time.

const at = process.argv.indexOf("--work");
const given = at === -1 ? undefined : process.argv[at + 1];
if (!given || given.startsWith("--")) throw new Error("--work <scratch folder> is required");
const work = resolve(given);
// A symlinked or foreign scratch folder could point the install and the writes below at a place nobody chose, so it is
// refused before anything is written, as the repository's scripts rule asks. A missing folder is fine: it is made below.
try {
  const here = lstatSync(work);
  if (here.isSymbolicLink()) throw new Error("--work must not be a symlink");
  if (!here.isDirectory()) throw new Error("--work must be a folder");
  if (typeof process.getuid === "function" && here.uid !== process.getuid()) throw new Error("--work must be owned by the user running the script");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
// The real path of the nearest folder that exists, with the not-yet-made rest put back, so a link anywhere above the
// scratch folder is followed before it is compared with the checkout.
function realOf(path) {
  let head = path;
  const rest = [];
  while (!existsSync(head)) {
    rest.unshift(basename(head));
    const parent = dirname(head);
    if (parent === head) break;
    head = parent;
  }
  return join(realpathSync(head), ...rest);
}
const inside = relative(realpathSync(REPO), realOf(work));
// "..foo" is a folder inside the checkout, so only ".." itself and ".." followed by a separator mean "outside".
const outside = inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside);
if (!outside) throw new Error("--work must be outside the repository, so no manifest or lockfile of it can change");
mkdirSync(join(work, "entries"), { recursive: true });

writeFileSync(join(work, "package.json"), `${JSON.stringify({ name: "scratch-bundle-measure", private: true, version: "0.0.0", dependencies: PINS }, null, 2)}\n`);
if (!existsSync(join(work, "node_modules", "esbuild"))) {
  // Scripts stay off, so no installed package can run anything; esbuild's binary arrives as an optional package. An install
  // that has not finished within INSTALL_TIMEOUT_MS is stopped and the run fails, so a stalled registry cannot hang it.
  execFileSync("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--no-package-lock", "--legacy-peer-deps", "--prefix", work], { stdio: "inherit", timeout: INSTALL_TIMEOUT_MS });
}
for (const [name, wanted] of Object.entries(PINS)) {
  const found = JSON.parse(readFileSync(join(work, "node_modules", name, "package.json"), "utf8")).version;
  if (found !== wanted) throw new Error(`${name} is ${found} in the scratch folder, not the pinned ${wanted}`);
}
const { build } = createRequire(join(work, "package.json"))("esbuild");

const kit = join(REPO, "packages/ui-kit/src");
const ENTRIES = [
  ["kit-switch", "the kit's Switch (baseline)", `export { Switch } from ${JSON.stringify(join(kit, "Switch.tsx"))};`],
  ["kit-menu", "the kit's Menu (baseline)", `export { Menu } from ${JSON.stringify(join(kit, "Menu.tsx"))};`],
  ["kit-field", "the kit's Field (baseline)", `export { Field } from ${JSON.stringify(join(kit, "Field.tsx"))};`],
  ["kit-all", "every export of the kit's index (upper bound)", `export * from ${JSON.stringify(join(kit, "index.ts"))};`],
  ["assistant-ui", "assistant-ui: provider, external-store runtime, thread, composer and message primitives", 'export { AssistantRuntimeProvider, useExternalStoreRuntime, ThreadPrimitive, ComposerPrimitive, MessagePrimitive } from "@assistant-ui/react";'],
  ["streamdown", "Streamdown: its one component", 'export { Streamdown } from "streamdown";'],
  ["base-ui-switch-progress", "Base UI: Switch and Progress", 'export { Switch } from "@base-ui/react/switch";\nexport { Progress } from "@base-ui/react/progress";'],
  ["base-ui-menu", "Base UI: Menu (the gap the matrix names)", 'export { Menu } from "@base-ui/react/menu";'],
  ["base-ui-dialog", "Base UI: Dialog (the gap the matrix names)", 'export { Dialog } from "@base-ui/react/dialog";'],
  ["aria-search", "React Aria Components: SearchField", 'export { SearchField, Input, Button, Label } from "react-aria-components";'],
  ["aria-menu", "React Aria Components: Menu with its popover (the gap the matrix names)", 'export { MenuTrigger, Menu, MenuItem, Popover } from "react-aria-components";'],
  ["recharts-bar", "Recharts: a labelled bar chart with a tooltip", 'export { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from "recharts";'],
  ["markdown-gfm", "react-markdown with remark-gfm (what the desktop already ships)", 'export { default as Markdown } from "react-markdown";\nexport { default as remarkGfm } from "remark-gfm";'],
  ["lucide-six", "Lucide: six named icons (the meanings the matrix finds missing)", 'export { Play, Save, Hash, TrendingUp, ListChecks, Image } from "lucide-react";'],
];

// Names the installed package (and version) whose source holds each token, among the inputs esbuild reports as contributing
// bytes to the output. The product's own scan reads built text only, so this is what a decision to patch or drop a
// package needs; it is read from the scratch folder's files, never from memory.
function holders(metafile) {
  const found = new Map();
  for (const output of Object.values(metafile.outputs)) {
    for (const [input, info] of Object.entries(output.inputs)) {
      if (info.bytesInOutput === 0) continue;
      const parts = input.split("node_modules/");
      if (parts.length < 2) continue; // The kit's own source: not a candidate.
      let text;
      try { text = readFileSync(join(work, input), "utf8"); } catch { continue; }
      const tail = parts[parts.length - 1].split("/");
      const name = tail[0].startsWith("@") ? `${tail[0]}/${tail[1]}` : tail[0];
      const folder = `${parts.slice(0, -1).join("node_modules/")}node_modules/${name}`;
      const version = JSON.parse(readFileSync(join(work, folder, "package.json"), "utf8")).version;
      for (const token of LOOKBEHIND) {
        if (!text.includes(token)) continue;
        const owners = found.get(token) ?? new Set();
        owners.add(`${name}@${version}`);
        found.set(token, owners);
      }
    }
  }
  return found;
}

const kib = (bytes) => (bytes / 1024).toFixed(1);
let failed = 0;
console.log("id | what | raw KiB | gzip KiB | lookbehind");
for (const [id, what, source] of ENTRIES) {
  const entry = join(work, "entries", `${id}.mjs`);
  writeFileSync(entry, `${source}\n`);
  try {
    const result = await build({
      entryPoints: [entry], bundle: true, minify: true, format: "esm", platform: "browser", target: "es2022", write: false, logLevel: "silent",
      external: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime", "react-dom/*"],
      define: { "process.env.NODE_ENV": '"production"' }, loader: { ".css": "empty" }, metafile: true,
      absWorkingDir: work, nodePaths: [join(work, "node_modules")],
    });
    const code = result.outputFiles.map((file) => file.text).join("\n");
    const raw = Buffer.byteLength(code);
    const gzip = gzipSync(code, { level: constants.Z_BEST_COMPRESSION }).length;
    const found = LOOKBEHIND.filter((token) => code.includes(token));
    console.log(`${id} | ${what} | ${kib(raw)} | ${kib(gzip)} | ${found.length ? `FOUND ${found.join(" ")}` : "none"}`);
    for (const [token, owners] of holders(result.metafile)) console.log(`  ${id}: ${token} is in the source of ${[...owners].join(", ")}`);
  } catch (error) {
    failed += 1;
    console.log(`${id} | ${what} | ERROR | ERROR | ${String(error.message).split("\n")[0]}`);
  }
}
console.log(failed === 0 ? "RESULT every entry built" : `RESULT ${failed} entries did not build`);
process.exitCode = failed === 0 ? 0 : 1;
