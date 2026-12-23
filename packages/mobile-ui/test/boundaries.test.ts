// The package's boundary (item 335b, Gate G3), read from the files on disk:
// - nothing in src/ reaches outside the package but React and its declared @manut/* dependencies: never an app, never a
//   relative path climbing out of the package;
// - nothing in it loads a `fonts.css`, since each host loads its fonts under its own Content Security Policy;
// - the web's standalone link pages (/approve/, /delete/, /join/) and every module they import never reach this package,
//   so a link a shop owner opens from LINE stays small (only `/app/`, apps/web/app/index.html, may import it);
// - the desktop app imports nothing from it;
// - the iPhone app reaches into the web and desktop apps only where docs/decisions/335b-mobile-ui.md says why.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const PACKAGE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = resolve(PACKAGE, "../..");
const SOURCE = /\.(ts|tsx|mts|js|jsx|css)$/;

/** Every source file under `dir`, leaving out installed packages and build output. */
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  // Reading directory entries with types avoids a separate stat syscall for every regular file and folder.
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const name = entry.name;
    if (name === "node_modules" || name === "dist" || name === "target" || name === "gen" || name.startsWith(".")) continue;
    const path = join(dir, name);
    const isDir = entry.isDirectory() || (entry.isSymbolicLink() && statSync(path).isDirectory());
    if (isDir) out.push(...filesUnder(path));
    else if (SOURCE.test(name)) out.push(path);
  }
  return out;
}

const fileTextCache = new Map<string, string>();
/** Reads each source file once per test run so repeated boundary checks share the same text. */
function readSource(path: string): string {
  let text = fileTextCache.get(path);
  if (text === undefined) {
    text = readFileSync(path, "utf8");
    fileTextCache.set(path, text);
  }
  return text;
}

/** Every module a file names: `import ... from "x"`, `import "x"`, `export ... from "x"`, `import("x")`, and a stylesheet's
 *  `@import "x"` or `@import url(x)`. Comments are dropped first, so a path named in a sentence is not an import. */
function importsOf(text: string): string[] {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  const found: string[] = [];
  for (const m of code.matchAll(/\b(?:import|export)(?![\w$])[^"'`;]*?\bfrom\s*["']([^"']+)["']/g)) found.push(m[1]!);
  for (const m of code.matchAll(/\bimport\s*["']([^"']+)["']/g)) found.push(m[1]!);
  for (const m of code.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)) found.push(m[1]!);
  for (const m of code.matchAll(/@import\s+(?:url\()?\s*["']?([^"')\s;]+)/g)) found.push(m[1]!);
  return found;
}

/** The package a bare specifier names: `@scope/name` or `name`, without a subpath. */
const packageOf = (spec: string) => (spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]!);

const manifest = JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8")) as {
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};
const declared = new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.peerDependencies ?? {})]);

describe("importsOf", () => {
  it("reads each way a module is named, and not a path named in a comment", () => {
    const text = [
      'import a from "a";',
      'import { b } from "@x/b/sub";',
      'export { c } from "./c";',
      'import "./d.css";',
      'const e = await import("e");',
      'const e2 = await import ("../../../packages/mobile-ui/src/index");',
      '@import url("f.css");',
      '// import g from "g";',
      "/* import h from 'h'; */",
      'import type {\n  I,\n} from "i";',
      'export*from"j";',
      'import{k}from"k";',
      'export{l}from"l";',
      "const exports = 1; exports from_x;",
    ].join("\n");
    expect(importsOf(text).sort()).toEqual(["../../../packages/mobile-ui/src/index", "./c", "./d.css", "@x/b/sub", "a", "e", "f.css", "i", "j", "k", "l"]);
  });
});

describe("@manut/mobile-ui's own code", () => {
  const sources = filesUnder(join(PACKAGE, "src"));

  it("is there to check", () => {
    expect(sources.length).toBeGreaterThan(10);
  });

  it("imports only React, its declared @manut packages and its own files", () => {
    const outside: string[] = [];
    for (const file of sources) {
      for (const spec of importsOf(readSource(file))) {
        const where = `${relative(ROOT, file)}: ${spec}`;
        if (spec.startsWith(".")) {
          const to = resolve(dirname(file), spec);
          if (to !== PACKAGE && !to.startsWith(PACKAGE + sep)) outside.push(where);
          else if (to.split(sep).includes("node_modules")) outside.push(where);
        } else if (spec.startsWith("/") || /^[a-z]+:/i.test(spec)) {
          outside.push(where);
        } else {
          const name = packageOf(spec);
          if (!declared.has(name)) outside.push(where);
        }
      }
    }
    expect(outside).toEqual([]);
    // Only React, the house's own packages and the terminal's two (xterm and its fit addon, which the Your Mac terminal page
    // drew from the web app's folder before item rfd2 moved it here) are declared, so nothing else could pass above.
    const TERMINAL = ["@xterm/xterm", "@xterm/addon-fit"];
    for (const name of declared) expect(name === "react" || name === "react-dom" || name.startsWith("@manut/") || TERMINAL.includes(name), name).toBe(true);
    expect(declared.has("@manut/mobile-ui")).toBe(false);
  });

  it("loads no fonts.css", () => {
    const fonts = sources.flatMap((file) => importsOf(readSource(file)).filter((spec) => /(^|\/)fonts\.css$/.test(spec)).map((spec) => `${relative(ROOT, file)}: ${spec}`));
    expect(fonts).toEqual([]);
  });
});

/** A relative import as the bundler finds it: the file itself, with a source extension, or a folder's index. */
function resolveLocal(from: string, spec: string): string | null {
  const base = resolve(dirname(from), spec);
  for (const path of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(path) && statSync(path).isFile()) return path;
  }
  return null;
}

/** Every module reachable from `entries` by relative imports, with every bare specifier each one names. */
function graphOf(entries: readonly string[]): { files: Set<string>; bare: Map<string, string[]> } {
  const files = new Set<string>();
  const bare = new Map<string, string[]>();
  const todo = [...entries];
  while (todo.length > 0) {
    const file = todo.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    for (const spec of importsOf(readSource(file))) {
      if (spec.startsWith(".")) {
        const next = resolveLocal(file, spec);
        if (next && SOURCE.test(next)) todo.push(next);
      } else {
        bare.set(spec, [...(bare.get(spec) ?? []), relative(ROOT, file)]);
      }
    }
  }
  return { files, bare };
}

describe("the web's standalone link pages", () => {
  const web = join(ROOT, "apps/web/src");
  const pages = ["approve/ApprovePage.tsx", "delete/DeletePage.tsx", "join/JoinPage.tsx"].map((p) => join(web, p));
  const { files, bare } = graphOf(pages);

  it("are read whole, with the shared pieces they draw from", () => {
    for (const page of pages) expect(files.has(page), page).toBe(true);
    // The pieces they share with the owner's app are in the walk, so the rule below covers them too.
    for (const shared of ["ui/marks.tsx", "ui/owner.tsx", "format.ts"]) expect(files.has(join(web, shared)), shared).toBe(true);
  });

  it("never reach @manut/mobile-ui, by name or by path", () => {
    const reach = [...bare.entries()].filter(([spec]) => spec === "@manut/mobile-ui" || spec.startsWith("@manut/mobile-ui/"));
    expect(reach).toEqual([]);
    const byPath = [...files].filter((file) => file.startsWith(PACKAGE + sep) || /(^|\/)app\/mac\//.test(relative(web, file)));
    expect(byPath).toEqual([]);
  });
});

describe("the desktop app", () => {
  it("imports nothing from @manut/mobile-ui", () => {
    const desktop = join(ROOT, "apps/desktop");
    const dirs = ["src", "e2e"].map((d) => join(desktop, d)).filter(existsSync);
    const reach: string[] = [];
    for (const file of dirs.flatMap(filesUnder)) {
      const raw = readSource(file);
      // Every match below names `@manut/mobile-ui` or a relative path entering `packages/mobile-ui`, so any desktop file
      // without the substring `mobile-ui` (case-insensitively) cannot match and skips the six full-file regex scans.
      if (!/mobile-ui/i.test(raw)) continue;
      for (const spec of importsOf(raw)) {
        const toPackage = spec.startsWith(".") && resolve(dirname(file), spec).startsWith(PACKAGE);
        if (spec === "@manut/mobile-ui" || spec.startsWith("@manut/mobile-ui/") || toPackage) reach.push(`${relative(ROOT, file)}: ${spec}`);
      }
    }
    expect(reach).toEqual([]);
    const manifestText = readFileSync(join(desktop, "package.json"), "utf8");
    expect(manifestText).not.toContain("@manut/mobile-ui");
  });
});

describe("the iPhone app", () => {
  it("reaches into the desktop app only where the decisions file says why, and never into the web app", () => {
    // docs/decisions/335b-mobile-ui.md lists each, with its reason. A new one is a decision first. The web app is not on
    // the list at all: what the phone drew from it moved here (docs/decisions/rfd2-phone-off-web.md).
    const allowed = [
      "src/main.tsx: ../../desktop/src/theme/fonts.css",
      "src/strings.ts: ../../desktop/src/i18n/en/mfeed",
      "src/strings.ts: ../../desktop/src/i18n/en/phone",
      "src/strings.ts: ../../desktop/src/i18n/th/mfeed",
      "src/strings.ts: ../../desktop/src/i18n/th/phone",
    ];
    const phone = join(ROOT, "apps/phone");
    const reach: string[] = [];
    for (const file of [...filesUnder(join(phone, "src")), ...filesUnder(join(phone, "test"))]) {
      for (const spec of importsOf(readSource(file))) {
        if (!spec.startsWith(".")) continue;
        const to = resolve(dirname(file), spec);
        if (to.startsWith(join(ROOT, "apps/web") + sep)) reach.push(`${relative(phone, file)}: ${spec}`);
      }
    }
    expect(reach).toEqual([]);
    const outside: string[] = [];
    for (const file of filesUnder(join(phone, "src"))) {
      for (const spec of importsOf(readSource(file))) {
        if (!spec.startsWith(".")) continue;
        const to = resolve(dirname(file), spec);
        if (!to.startsWith(phone + sep)) outside.push(`${relative(phone, file)}: ${spec}`);
      }
    }
    expect(outside.sort()).toEqual(allowed);
  });

  it("imports no app, by a path", () => {
    const apps = join(ROOT, "apps") + sep;
    const reach: string[] = [];
    for (const file of filesUnder(join(PACKAGE, "src"))) {
      for (const spec of importsOf(readSource(file))) {
        if (spec.startsWith(".") && resolve(dirname(file), spec).startsWith(apps)) reach.push(`${relative(PACKAGE, file)}: ${spec}`);
      }
    }
    expect(reach).toEqual([]);
  });
});
