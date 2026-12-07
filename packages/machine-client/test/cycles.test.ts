// Circular-import regression guard for `@manut/machine-client`, plus structural contract checks for `MoveRemote`
// (docs/decisions/rf-machine-client-cycle.md). Checks the full TypeScript import graph under `src/`, including
// `import type`, `export ... from`, and dynamic `import()`, so neither a runtime cycle nor a type-only back-edge
// between `remote.ts` and `move.ts` (or any other modules in this package) can return silently.
import { describe, expect, expectTypeOf, it } from "vitest";
import { mayMove, moveRoadOf, remoteSource, remoteTarget, type MoveRemote } from "../src/move";
import type { MacRemote } from "../src/remote";
import type { Message } from "../src/session";

declare global {
  interface ImportMeta {
    glob(pattern: string, options: { query: "?raw"; import: "default"; eager: true }): Record<string, string>;
  }
}

interface Token {
  readonly kind: "ident" | "string" | "template" | "punct" | "other";
  readonly value: string;
}

const REGEX_AFTER_KEYWORDS = new Set([
  "await",
  "break",
  "case",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "export",
  "in",
  "instanceof",
  "new",
  // `of` is deliberately absent: it is a regex-enabling keyword only inside a `for (... of ...)` header, which the
  // tokenizer decides by position (`parenIsForHeader`), because elsewhere it is an ordinary identifier and `/` divides.
  "return",
  "throw",
  "typeof",
  "void",
  "yield",
]);

/** Control-statement keywords whose `(...)` header can be immediately followed by a statement starting with a regex literal. */
const CONTROL_PAREN_KEYWORDS = new Set(["for", "if", "while", "with"]);

// Identifiers follow ECMAScript's ID_Start and ID_Continue so a name such as `π` or an astral letter is one identifier
// and a following `/` divides. The callers pass whole code points, never single UTF-16 units of a surrogate pair.
const isIdentStart = (ch: string): boolean => /[\p{ID_Start}_$]/u.test(ch);
const isIdentPart = (ch: string): boolean => /[\p{ID_Continue}$\u200C\u200D]/u.test(ch);
const codePointAt = (text: string, at: number): string => String.fromCodePoint(text.codePointAt(at)!);

/** Tokenizes TypeScript source while skipping comments, strings, template literals (scanning `${...}` expressions),
 *  and regex literals so module specifiers are read only from real import/export syntax. */
function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const n = source.length;
  // Track brace depth inside template literal `${...}` interpolations so closing `}` resumes scanning the template.
  const templateBraceDepths: number[] = [];
  // Track whether each open `(` belongs to a control-statement header (`if`, `while`, `for`, `for await`, `with`) so its
  // matching `)` permits a regex literal while an expression `)` preserves division scanning.
  const parenAllowsRegexAfter: boolean[] = [];
  // Parallel to the stack above: whether each open `(` is a `for` header, the only place `of` takes a regex operand.
  const parenIsForHeader: boolean[] = [];
  let i = 0;
  let canStartRegex = true;
  // Index of the last token that was a postfix `!`, so a second `!` straight after it is also postfix (`a!! / 2`).
  let postfixBangAt = -1;
  // The token count when a line break was last skipped: a line break precedes the next token exactly when this equals
  // `tokens.length`. A `!` after a line break is never a non-null assertion (it starts a new statement), so it is prefix.
  let lineBreakAt = -1;

  const isPropertyDot = (tok: Token | undefined): boolean => tok?.kind === "punct" && (tok.value === "." || tok.value === "?.");

  const scanTemplateChunk = (isHead: boolean): void => {
    let value = "";
    while (i < n) {
      const ch = source[i]!;
      if (ch === "\\" && i + 1 < n) {
        value += source[i + 1]!;
        i += 2;
        continue;
      }
      if (ch === "`") {
        i++;
        // Preserve no-substitution template text so dynamic `import(\`./x\`)` keeps its literal module specifier.
        tokens.push(isHead ? { kind: "template", value } : { kind: "other", value: "`" });
        canStartRegex = false;
        return;
      }
      if (ch === "$" && source[i + 1] === "{") {
        i += 2;
        templateBraceDepths.push(0);
        canStartRegex = true;
        return;
      }
      value += ch;
      i++;
    }
  };

  while (i < n) {
    const ch = source[i]!;
    if (/\s/.test(ch)) {
      if (/[\n\r\u2028\u2029]/.test(ch)) lineBreakAt = tokens.length;
      i++;
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      i += 2;
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
        if (/[\n\r\u2028\u2029]/.test(source[i]!)) lineBreakAt = tokens.length;
        i++;
      }
      i += 2;
      continue;
    }
    if (ch === "'" || ch === "\"") {
      const quote = ch;
      i++;
      let value = "";
      while (i < n && source[i] !== quote) {
        if (source[i] === "\\" && i + 1 < n) {
          value += source[i + 1]!;
          i += 2;
        } else {
          value += source[i]!;
          i++;
        }
      }
      i++;
      tokens.push({ kind: "string", value });
      canStartRegex = false;
      continue;
    }
    if (ch === "`") {
      i++;
      scanTemplateChunk(true);
      continue;
    }
    if (ch === "/" && canStartRegex) {
      i++;
      let inClass = false;
      while (i < n) {
        const rc = source[i]!;
        if (rc === "\\") {
          i += 2;
          continue;
        }
        if (rc === "[") inClass = true;
        else if (rc === "]") inClass = false;
        else if (rc === "/" && !inClass) {
          i++;
          while (i < n && /[a-z]/i.test(source[i]!)) i++;
          break;
        } else if (rc === "\n") {
          break;
        }
        i++;
      }
      tokens.push({ kind: "other", value: "/" });
      canStartRegex = false;
      continue;
    }
    if (isIdentStart(codePointAt(source, i))) {
      const start = i;
      i += codePointAt(source, i).length;
      while (i < n && isIdentPart(codePointAt(source, i))) i += codePointAt(source, i).length;
      const value = source.slice(start, i);
      tokens.push({ kind: "ident", value });
      const prevTok = tokens[tokens.length - 2];
      canStartRegex =
        !isPropertyDot(prevTok) &&
        (REGEX_AFTER_KEYWORDS.has(value) || (value === "of" && parenIsForHeader[parenIsForHeader.length - 1] === true));
      continue;
    }
    if (/[0-9]/.test(ch)) {
      i++;
      while (i < n && /[0-9a-zA-Z._]/.test(source[i]!)) i++;
      tokens.push({ kind: "other", value: "0" });
      canStartRegex = false;
      continue;
    }
    if (ch === "{" && templateBraceDepths.length > 0) {
      templateBraceDepths[templateBraceDepths.length - 1]!++;
      tokens.push({ kind: "punct", value: "{" });
      i++;
      canStartRegex = true;
      continue;
    }
    if (ch === "}" && templateBraceDepths.length > 0) {
      const top = templateBraceDepths[templateBraceDepths.length - 1]!;
      if (top === 0) {
        templateBraceDepths.pop();
        i++;
        scanTemplateChunk(false);
        continue;
      }
      templateBraceDepths[templateBraceDepths.length - 1] = top - 1;
      tokens.push({ kind: "punct", value: "}" });
      i++;
      canStartRegex = true;
      continue;
    }
    if ((ch === "+" && source[i + 1] === "+") || (ch === "-" && source[i + 1] === "-")) {
      tokens.push({ kind: "punct", value: ch + ch });
      i += 2;
      canStartRegex = false;
      continue;
    }
    if (ch === "?" && source[i + 1] === ".") {
      tokens.push({ kind: "punct", value: "?." });
      i += 2;
      canStartRegex = true;
      continue;
    }
    if (ch === "(") {
      const prev = tokens[tokens.length - 1];
      const prevPrev = tokens[tokens.length - 2];
      const prevPrevPrev = tokens[tokens.length - 3];
      const isControlHeader =
        (prev?.kind === "ident" && CONTROL_PAREN_KEYWORDS.has(prev.value) && !isPropertyDot(prevPrev)) ||
        (prev?.kind === "ident" && prev.value === "await" && prevPrev?.kind === "ident" && prevPrev.value === "for" && !isPropertyDot(prevPrevPrev));
      parenAllowsRegexAfter.push(isControlHeader);
      parenIsForHeader.push(
        (prev?.kind === "ident" && prev.value === "for" && !isPropertyDot(prevPrev)) ||
          (prev?.kind === "ident" && prev.value === "await" && prevPrev?.kind === "ident" && prevPrev.value === "for" && !isPropertyDot(prevPrevPrev)),
      );
      tokens.push({ kind: "punct", value: "(" });
      i++;
      canStartRegex = true;
      continue;
    }
    if (ch === ")") {
      const allowsRegex = parenAllowsRegexAfter.pop() ?? false;
      parenIsForHeader.pop();
      tokens.push({ kind: "punct", value: ")" });
      i++;
      canStartRegex = allowsRegex;
      continue;
    }
    // A `!` straight after an operand is a postfix non-null assertion, so a slash after it divides; a prefix `!`
    // (after an operator, an opening bracket or a keyword such as `return`) still lets a regex literal follow.
    const prevForBang = tokens[tokens.length - 1];
    const isPostfixBang =
      ch === "!" &&
      lineBreakAt !== tokens.length &&
      source[i + 1] !== "=" &&
      prevForBang !== undefined &&
      (prevForBang.kind === "string" ||
        prevForBang.kind === "other" ||
        (prevForBang.kind === "ident" && !REGEX_AFTER_KEYWORDS.has(prevForBang.value)) ||
        (prevForBang.kind === "punct" && (prevForBang.value === ")" || prevForBang.value === "]")) ||
        (prevForBang.kind === "punct" && prevForBang.value === "!" && postfixBangAt === tokens.length - 1));
    if (isPostfixBang) postfixBangAt = tokens.length;
    tokens.push({ kind: "punct", value: ch });
    i++;
    canStartRegex = ch !== "]" && !isPostfixBang;
  }
  return tokens;
}

/** Extracts every module specifier named by static `import`, `import type`, `export ... from`, or dynamic `import(...)`. */
function extractModuleSpecifiers(source: string): string[] {
  const tokens = tokenize(source);
  const specifiers: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    const prev = i > 0 ? tokens[i - 1] : undefined;
    const isPropertyAccess = prev?.kind === "punct" && (prev.value === "." || prev.value === "?.");
    if (isPropertyAccess || tok.kind !== "ident") continue;

    if (tok.value === "import") {
      const next = tokens[i + 1];
      if (!next) continue;
      // Ignore `import.meta` property expressions and object/type member keys like `{ import: ... }`.
      if (next.kind === "punct" && (next.value === "." || next.value === ":")) continue;
      // Dynamic `import("./x")`, `import(\`./x\`)`, or TypeScript `import("./x").Foo` type query.
      if (next.kind === "punct" && next.value === "(") {
        // `import(("./x"))` names the same module as `import("./x")`, so unwrap parentheses around the literal and
        // require the same number of closing ones. An arbitrary expression is still not a module specifier.
        let argAt = i + 2;
        let wrappers = 0;
        while (tokens[argAt]?.kind === "punct" && tokens[argAt]?.value === "(") {
          argAt++;
          wrappers++;
        }
        const arg = tokens[argAt];
        let closeAt = argAt + 1;
        for (let w = 0; w < wrappers; w++, closeAt++) {
          const close = tokens[closeAt];
          if (close?.kind !== "punct" || close.value !== ")") {
            closeAt = -1;
            break;
          }
        }
        const after = closeAt === -1 ? undefined : tokens[closeAt];
        if ((arg?.kind === "string" || arg?.kind === "template") && after?.kind === "punct" && (after.value === ")" || after.value === ",")) {
          specifiers.push(arg.value);
          i = closeAt;
        }
        continue;
      }
      // Side-effect `import "./x"`.
      if (next.kind === "string") {
        specifiers.push(next.value);
        i += 1;
        continue;
      }
      // Static `import ... from "./x"` (including `import type` and multiline import clauses).
      let depth = 0;
      for (let j = i + 1; j < tokens.length; j++) {
        const cur = tokens[j]!;
        if (cur.kind === "punct" && cur.value === "{") {
          depth++;
        } else if (cur.kind === "punct" && cur.value === "}") {
          depth = Math.max(0, depth - 1);
        } else if (depth === 0 && cur.kind === "punct" && cur.value === "=") {
          // `import R = require("./x")` and `import type R = require("./x")` name a module without `from`.
          const req = tokens[j + 1];
          const open = tokens[j + 2];
          const arg = tokens[j + 3];
          const close = tokens[j + 4];
          // Only `import R =` and `import type R =` are alias headers; a class field `import = require("./x")` is not.
          const isAliasHeader =
            (j === i + 2 && tokens[i + 1]?.kind === "ident") ||
            (j === i + 3 && tokens[i + 1]?.kind === "ident" && tokens[i + 1]?.value === "type" && tokens[i + 2]?.kind === "ident");
          if (
            isAliasHeader && req?.kind === "ident" && req.value === "require" && open?.kind === "punct" && open.value === "(" &&
            arg?.kind === "string" && close?.kind === "punct" && close.value === ")"
          ) {
            specifiers.push(arg.value);
            i = j + 4;
          }
          break;
        } else if (depth === 0 && cur.kind === "punct" && cur.value === ";") {
          break;
        } else if (depth === 0 && cur.kind === "ident" && cur.value === "from" && tokens[j + 1]?.kind === "string") {
          specifiers.push(tokens[j + 1]!.value);
          i = j + 1;
          break;
        }
      }
      continue;
    }

    if (tok.value === "export") {
      let j = i + 1;
      if (tokens[j]?.kind === "ident" && tokens[j]?.value === "type") j++;
      const cur = tokens[j];
      if (!cur || cur.kind !== "punct") continue;
      if (cur.value === "*") {
        j++;
        if (tokens[j]?.kind === "ident" && tokens[j]?.value === "as" && tokens[j + 1]?.kind === "ident") j += 2;
        if (tokens[j]?.kind === "ident" && tokens[j]?.value === "from" && tokens[j + 1]?.kind === "string") {
          specifiers.push(tokens[j + 1]!.value);
          i = j + 1;
        }
      } else if (cur.value === "{") {
        let depth = 1;
        j++;
        while (j < tokens.length && depth > 0) {
          if (tokens[j]?.kind === "punct" && tokens[j]?.value === "{") depth++;
          else if (tokens[j]?.kind === "punct" && tokens[j]?.value === "}") depth--;
          j++;
        }
        if (tokens[j]?.kind === "ident" && tokens[j]?.value === "from" && tokens[j + 1]?.kind === "string") {
          specifiers.push(tokens[j + 1]!.value);
          i = j + 1;
        }
      }
    }
  }
  return specifiers;
}

/** Resolves a relative specifier from a POSIX path under `src/` against the set of known source files, returning `null` if it escapes `src/` or does not match a file. */
function resolveRelative(from: string, spec: string, known: ReadonlySet<string>): string | null {
  const parts = from.split("/").slice(0, -1);
  for (const seg of spec.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  const base = parts.join("/");
  const stripped = base.endsWith(".js") ? base.slice(0, -3) : base;
  // At the source root `base` is empty, so the directory index is `index.ts`, not `/index.ts`.
  const indexCandidate = stripped === "" ? "index.ts" : `${stripped}/index.ts`;
  const indexDeclCandidate = stripped === "" ? "index.d.ts" : `${stripped}/index.d.ts`;
  // A trailing separator names a directory, so only its index files may match (`./dir/` never picks `dir.ts`).
  const directoryOnly = spec.endsWith("/");
  // Compiler order: a `.ts` file wins over a `.d.ts` beside it, and a file wins over a directory index.
  const candidates = directoryOnly
    ? [indexCandidate, indexDeclCandidate]
    : [base, `${stripped}.ts`, `${stripped}.d.ts`, indexCandidate, indexDeclCandidate];
  for (const candidate of candidates) {
    if (known.has(candidate)) return candidate;
  }
  return null;
}

/** Detects circular dependencies via DFS back-edges; returns an empty list if and only if the graph is acyclic. */
function findCycles(graph: ReadonlyMap<string, readonly string[]>): string[][] {
  const color = new Map<string, "visiting" | "done">();
  const stack: string[] = [];
  const seen = new Set<string>();
  const cycles: string[][] = [];

  const nodes = [...graph.keys()].sort();
  const visit = (node: string): void => {
    color.set(node, "visiting");
    stack.push(node);
    for (const next of [...(graph.get(node) ?? [])].sort()) {
      const state = color.get(next);
      if (state === "visiting") {
        const at = stack.indexOf(next);
        const ring = stack.slice(at);
        // Rotate the cycle to start at its lexicographically smallest file so equivalent rings deduplicate deterministically.
        let minIdx = 0;
        for (let k = 1; k < ring.length; k++) {
          if (ring[k]! < ring[minIdx]!) minIdx = k;
        }
        const canonical = [...ring.slice(minIdx), ...ring.slice(0, minIdx)];
        const key = canonical.join(" -> ");
        if (!seen.has(key)) {
          seen.add(key);
          cycles.push(canonical);
        }
      } else if (!state && graph.has(next)) {
        visit(next);
      }
    }
    stack.pop();
    color.set(node, "done");
  };

  for (const node of nodes) {
    if (!color.has(node)) visit(node);
  }
  return cycles;
}

/** Collects every node reachable from `start` via directed edges in `graph`. */
function reachableFrom(graph: ReadonlyMap<string, readonly string[]>, start: string): Set<string> {
  const visited = new Set<string>();
  const queue = [...(graph.get(start) ?? [])];
  while (queue.length > 0) {
    const cur = queue.pop()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const next of graph.get(cur) ?? []) queue.push(next);
  }
  return visited;
}

const RAW_SOURCES = import.meta.glob("../src/**/*.ts", { query: "?raw", import: "default", eager: true });

/** The package's own name resolves through its `exports` entry (`"."` is `./src/index.ts`) under Bundler resolution. */
const SELF_PACKAGE = "@manut/machine-client";
const SELF_ENTRY = "index.ts";

function buildGraph(sources: ReadonlyMap<string, string>): { graph: Map<string, string[]>; unresolved: string[] } {
  const known = new Set(sources.keys());
  const graph = new Map<string, string[]>();
  const unresolved: string[] = [];

  for (const [file, content] of sources) {
    const edges = new Set<string>();
    for (const spec of extractModuleSpecifiers(content)) {
      // A self-import is a real edge to the entry file, which re-exports the rest; other bare specifiers are not ours.
      if (spec === SELF_PACKAGE) {
        if (known.has(SELF_ENTRY)) edges.add(SELF_ENTRY);
        else unresolved.push(`${file}: ${spec}`);
        continue;
      }
      if (!spec.startsWith(".")) continue;
      const target = resolveRelative(file, spec, known);
      if (!target) unresolved.push(`${file}: ${spec}`);
      else edges.add(target);
    }
    graph.set(file, [...edges].sort());
  }
  return { graph, unresolved };
}

function loadSourceGraph(): { graph: Map<string, string[]>; unresolved: string[] } {
  const sources = new Map<string, string>();
  for (const [key, content] of Object.entries(RAW_SOURCES)) {
    sources.set(key.replace(/^\.\.\/src\//, ""), content);
  }
  return buildGraph(sources);
}

describe("import extractor and cycle detector", () => {
  it("unwraps parentheses around a literal dynamic import but not around an expression", () => {
    expect(extractModuleSpecifiers('import(("./a"));')).toEqual(["./a"]);
    expect(extractModuleSpecifiers('import((("./b")));')).toEqual(["./b"]);
    expect(extractModuleSpecifiers('import(("./c"), { with: {} });')).toEqual(["./c"]);
    expect(extractModuleSpecifiers('import(("./d") + suffix);')).toEqual([]);
    expect(extractModuleSpecifiers('import(("./e");')).toEqual([]);
  });

  it("limits a trailing-slash specifier to the directory index and keeps file candidates for the bare spelling", () => {
    const both = new Set(["a.ts", "dir.ts", "dir/index.ts"]);
    expect(resolveRelative("a.ts", "./dir/", both)).toBe("dir/index.ts");
    expect(resolveRelative("a.ts", "./dir", both)).toBe("dir.ts");
    expect(resolveRelative("a.ts", "./dir/", new Set(["a.ts", "dir.ts"]))).toBeNull();
  });

  it("treats an import of the package's own name as an edge to its entry file", () => {
    const { graph, unresolved } = buildGraph(
      new Map([
        ["index.ts", 'export * from "./move";'],
        ["move.ts", 'import type { MacRemote } from "@manut/machine-client"; import x from "@other/pkg";'],
      ]),
    );
    expect(unresolved).toEqual([]);
    expect(graph.get("move.ts")).toEqual(["index.ts"]);
    expect(findCycles(graph)).toEqual([["index.ts", "move.ts"]]);
    expect(buildGraph(new Map([["move.ts", 'import "@manut/machine-client";']])).unresolved).toEqual([
      "move.ts: @manut/machine-client",
    ]);
  });

  it("extracts static, type-only, re-export, and dynamic specifiers while ignoring comments, strings, templates, and regexes", () => {
    const sample = [
      'import a from "./a";',
      'import type {\n  B,\n} from "./b";',
      'import "./c";',
      'export * from "./d";',
      'export * as ns from "./e";',
      'export type { F } from "./f";',
      'const g = await import("./g");',
      'const gTpl = await import(`./g-template`);',
      'type H = import("./h").H;',
      'const interpolated = `${await import("./i")}`;',
      '// import x from "./comment-line";',
      '/* import y from "./comment-block"; */',
      'const str1 = "import z from \'./in-double-string\'";',
      "const str2 = 'export * from \"./in-single-string\"';",
      'const tpl = `import w from "./in-template"`;',
      'const re = /["\']import\\s+from/;',
      'if (ready) /"/.test(text);',
      'import "./after-if-regex";',
      'for (const item of items) /\'/.test(item);',
      'import "./after-for-regex";',
      // Same-line dynamic import after expression division: if `)` wrongly enabled regex mode, `/` would swallow this import to EOL.
      'const ratio = (a + b) / 2; const afterDiv = await import("./after-division");',
      'const obj = { import: (s: string) => s }; obj.import("./method-call");',
      'export const from = "./not-a-reexport";',
      'const meta = import.meta.url;',
    ].join("\n");
    expect(extractModuleSpecifiers(sample)).toEqual([
      "./a",
      "./b",
      "./c",
      "./d",
      "./e",
      "./f",
      "./g",
      "./g-template",
      "./h",
      "./i",
      "./after-if-regex",
      "./after-for-regex",
      "./after-division",
    ]);
    expect(resolveRelative("move.ts", "../outside", new Set(["move.ts", "outside.ts"]))).toBeNull();
  });

  it("starts a regex after break, continue and debugger on the next line, and keeps extracting real imports after it", () => {
    for (const keyword of ["break", "continue", "debugger"]) {
      const sample = `if (stop) ${keyword}\n/import(".")/.test(text);\nimport "./real";\n`;
      expect(extractModuleSpecifiers(sample)).toEqual(["./real"]);
    }
  });

  it("treats `of` as an identifier outside a for header, so a following slash divides and the import is kept", () => {
    expect(
      extractModuleSpecifiers('const of = 8; export const ratio = of / 2; import type { MacRemote } from "./remote";'),
    ).toEqual(["./remote"]);
    expect(extractModuleSpecifiers('const of = 8; const half = of / 2; import("./remote");')).toEqual(["./remote"]);
    expect(extractModuleSpecifiers('const x = y.of / 2; import "./after-property";')).toEqual(["./after-property"]);
  });

  it("still starts a regex after `of` inside a real for header", () => {
    expect(extractModuleSpecifiers('for (const x of /import(".")/.source) {}\nimport "./real";')).toEqual(["./real"]);
    expect(extractModuleSpecifiers('async function f() { for await (const x of /import(".")/.source) {} }\nimport "./real";')).toEqual([
      "./real",
    ]);
  });

  it("keeps division after a postfix non-null assertion out of regex mode, and a prefix `!` still starts a regex", () => {
    expect(extractModuleSpecifiers('const n = maybe! / 2; import("./remote");')).toEqual(["./remote"]);
    expect(extractModuleSpecifiers('const n = a[0]! / 2; const m = (b)! / 3; import("./remote");')).toEqual(["./remote"]);
    expect(extractModuleSpecifiers('const ok = !/import(".")/.test(text);\nimport "./real";')).toEqual(["./real"]);
    expect(extractModuleSpecifiers('function f() { return !/import(".")/.test(text); }\nimport "./real";')).toEqual(["./real"]);
  });

  it("keeps division after repeated postfix assertions out of regex mode", () => {
    expect(extractModuleSpecifiers('const n = maybe!! / 2; import("./remote");')).toEqual(["./remote"]);
    expect(extractModuleSpecifiers('const n = maybe!!! / 2; import("./remote");')).toEqual(["./remote"]);
    expect(extractModuleSpecifiers('const ok = !!/import(".")/.test(text);\nimport "./real";')).toEqual(["./real"]);
  });

  it("treats a `!` after a line break as prefix, so a regex literal after it stays a regex", () => {
    expect(extractModuleSpecifiers('maybe!\n!/import(".")/.test(text);\nimport "./real";')).toEqual(["./real"]);
    expect(extractModuleSpecifiers('const a = b\n!/import(".")/.test(text);\nimport "./real";')).toEqual(["./real"]);
    expect(extractModuleSpecifiers('f(x)\n!/import(".")/.test(text);\nimport "./real";')).toEqual(["./real"]);
    expect(extractModuleSpecifiers('maybe /* a\nb */ !/import(".")/.test(text);\nimport "./real";')).toEqual(["./real"]);
    expect(extractModuleSpecifiers('const n = maybe! / 2; import("./remote");')).toEqual(["./remote"]);
  });

  it("ignores a class field named import that is initialised with require", () => {
    expect(
      extractModuleSpecifiers('declare function require(s: string): unknown; export class Loader { import = require("./remote"); }'),
    ).toEqual([]);
  });

  it("reads non-ASCII and astral identifiers as identifiers, so a following slash divides", () => {
    expect(extractModuleSpecifiers('const π = 8; const half = π / 2; import("./remote");')).toEqual(["./remote"]);
    expect(extractModuleSpecifiers('const \u{1D4D0} = 8; const h = \u{1D4D0} / 2; import("./remote");')).toEqual(["./remote"]);
  });

  it("records external import assignments, with or without `type`, and ignores ordinary require calls", () => {
    expect(extractModuleSpecifiers('import type R = require("./remote"); export type Ref = R.MacRemote;')).toEqual(["./remote"]);
    expect(extractModuleSpecifiers('import R = require("./remote");')).toEqual(["./remote"]);
    expect(extractModuleSpecifiers('const R = require("./remote");')).toEqual([]);
    expect(extractModuleSpecifiers('import A = B.C; import "./real";')).toEqual(["./real"]);
  });

  it("resolves an extensionless import to a declaration file, preferring .ts when both exist", () => {
    expect(resolveRelative("a.ts", "./decl", new Set(["a.ts", "decl.d.ts"]))).toBe("decl.d.ts");
    expect(resolveRelative("a.ts", "./decl", new Set(["a.ts", "decl.ts", "decl.d.ts"]))).toBe("decl.ts");
    expect(resolveRelative("a.ts", "./dir", new Set(["a.ts", "dir/index.d.ts"]))).toBe("dir/index.d.ts");
  });

  it("resolves a root-level directory import to index.ts without a leading slash", () => {
    expect(resolveRelative("move.ts", "./", new Set(["move.ts", "index.ts"]))).toBe("index.ts");
    expect(resolveRelative("a/b.ts", "./", new Set(["a/b.ts", "a/index.ts"]))).toBe("a/index.ts");
  });

  it("reports 2-node, 3-node, self, type-only, and template dynamic-import cycles while accepting an acyclic diamond", () => {
    const twoNode = new Map([["remote.ts", ["move.ts"]], ["move.ts", ["remote.ts"]]]);
    expect(findCycles(twoNode)).toEqual([["move.ts", "remote.ts"]]);

    const threeNode = new Map([["a.ts", ["b.ts"]], ["b.ts", ["c.ts"]], ["c.ts", ["a.ts"]]]);
    expect(findCycles(threeNode)).toEqual([["a.ts", "b.ts", "c.ts"]]);

    const selfLoop = new Map([["self.ts", ["self.ts"]]]);
    expect(findCycles(selfLoop)).toEqual([["self.ts"]]);

    const diamond = new Map([["a.ts", ["b.ts", "c.ts"]], ["b.ts", ["d.ts"]], ["c.ts", ["d.ts"]], ["d.ts", []]]);
    expect(findCycles(diamond)).toEqual([]);

    // Verify both a type-only back-edge and a template dynamic-import back-edge are caught by the full extractor.
    for (const backEdge of ['import type { MacRemote } from "./remote";', "export const load = () => import(`./remote`);"]) {
      const syntheticSources = new Map([
        ["remote.ts", 'import { MOVE_REQUESTS } from "./move";'],
        ["move.ts", backEdge],
      ]);
      const known = new Set(syntheticSources.keys());
      const syntheticGraph = new Map<string, string[]>();
      for (const [file, code] of syntheticSources) {
        syntheticGraph.set(file, extractModuleSpecifiers(code).map((s) => resolveRelative(file, s, known)!));
      }
      expect(findCycles(syntheticGraph)).toEqual([["move.ts", "remote.ts"]]);
    }
  });
});

describe("@manut/machine-client module graph", () => {
  const { graph, unresolved } = loadSourceGraph();

  it("loads every source file and resolves every relative import under src/", () => {
    expect(graph.size).toBeGreaterThanOrEqual(20);
    expect(graph.has("move.ts")).toBe(true);
    expect(graph.has("remote.ts")).toBe(true);
    expect(graph.has("index.ts")).toBe(true);
    expect(unresolved).toEqual([]);
  });

  it("has zero circular dependencies across the full TypeScript import graph", () => {
    expect(findCycles(graph)).toEqual([]);
  });

  it("keeps the edge between remote.ts and move.ts strictly one-way (remote.ts -> move.ts)", () => {
    expect(graph.get("remote.ts")).toContain("move.ts");
    expect(reachableFrom(graph, "move.ts").has("remote.ts")).toBe(false);
  });
});

describe("MoveRemote structural contract", () => {
  it("is satisfied structurally by MacRemote at compile time", () => {
    expectTypeOf<MacRemote>().toExtend<MoveRemote>();
  });

  it("drives moveRoadOf, mayMove, remoteSource, and remoteTarget from a minimal MoveRemote without importing remote.ts", async () => {
    const asked: Message[] = [];
    const opened: { name: "move_out" | "move_in"; payload: Message }[] = [];
    const stub = (view: MoveRemote["view"], answer: Message | null = null): MoveRemote => ({
      view,
      may: (name) => name === "move_out",
      moveOpen: async (name, payload) => {
        opened.push({ name, payload });
        return answer;
      },
      moveAsk: async (message) => {
        asked.push(message);
        return answer;
      },
    });

    expect(moveRoadOf(stub({ phase: "checking" }))).toBe("relay");
    expect(moveRoadOf(stub({ phase: "paired", road: "relay" }))).toBe("relay");
    expect(moveRoadOf(stub({ phase: "paired", road: "tailnet" }))).toBe("door");
    expect(moveRoadOf(stub({ phase: "paired", road: "local" }))).toBe("door");
    expect(mayMove(stub({ phase: "paired" }))).toEqual({ out: true, in: false });

    // Missing `operation` or non-error notes fall back to `no_answer`, while a concrete operation note surfaces as the refusal reason.
    expect(await remoteSource(stub({ phase: "paired" })).list("p1", undefined)).toEqual({ ok: false, why: "no_answer" });
    expect(await remoteSource(stub({ phase: "paired", operation: { note: "done" } })).list("p1", undefined)).toEqual({ ok: false, why: "no_answer" });
    expect(await remoteSource(stub({ phase: "paired", operation: { note: "confirm" } })).list("p1", undefined)).toEqual({ ok: false, why: "no_answer" });
    expect(await remoteTarget(stub({ phase: "paired", operation: { note: "level" } })).open("a".repeat(64), "~/copy")).toEqual({ ok: false, why: "level" });
    expect(asked).toHaveLength(3);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.name).toBe("move_in");
  });
});
