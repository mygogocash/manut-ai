// Repo-wide supply-chain check: every third-party `uses:` across all GitHub Actions workflows and composite actions
// must be pinned to a full 40-character lowercase hexadecimal commit SHA (never a mutable tag or branch). Run by
// `node --test` (the root `pnpm test` and CI's Desktop tests job).
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const FULL_SHA = /^[^@\s]+@[0-9a-f]{40}$/;
const SAFE_LOCAL_ACTION = /^\.\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;

/** True only for clean relative local action paths (`./dir/sub`) with no traversal (`..`), `.` segment, or `//`. */
function isSafeLocalAction(ref) {
  if (!SAFE_LOCAL_ACTION.test(ref)) return false;
  const segments = ref.split("/").slice(1);
  return !segments.includes("..") && !segments.includes(".");
}

/** Decodes YAML 1.2 double-quoted string escape sequences (`\xHH`, `\uHHHH`, `\UHHHHHHHH`, and single-char escapes). */
function decodeYamlDoubleQuoted(raw) {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch !== "\\" || i + 1 >= raw.length) {
      out += ch;
      continue;
    }
    const next = raw[i + 1];
    if (next === "x" && /^[0-9a-fA-F]{2}$/.test(raw.slice(i + 2, i + 4))) {
      out += String.fromCodePoint(parseInt(raw.slice(i + 2, i + 4), 16));
      i += 3;
    } else if (next === "u" && /^[0-9a-fA-F]{4}$/.test(raw.slice(i + 2, i + 6))) {
      out += String.fromCodePoint(parseInt(raw.slice(i + 2, i + 6), 16));
      i += 5;
    } else if (next === "U" && /^[0-9a-fA-F]{8}$/.test(raw.slice(i + 2, i + 10))) {
      const cp = parseInt(raw.slice(i + 2, i + 10), 16);
      out += cp <= 0x10ffff ? String.fromCodePoint(cp) : raw.slice(i, i + 10);
      i += 9;
    } else {
      const simple = {
        "0": "\0", a: "\x07", b: "\b", t: "\t", "\t": "\t", n: "\n", v: "\v", f: "\f", r: "\r",
        e: "\x1b", " ": " ", '"': '"', "/": "/", "\\": "\\", N: "\u0085", _: "\u00a0", L: "\u2028", P: "\u2029",
      };
      out += Object.prototype.hasOwnProperty.call(simple, next) ? simple[next] : next;
      i += 1;
    }
  }
  return out;
}

const decodeYamlSingleQuoted = (raw) => raw.replace(/''/g, "'");

/** A YAML quoted scalar may only open at a token boundary (line start, whitespace, or `:`, `,`, `[`, `{`), never
 *  mid-word inside an unquoted plain scalar such as `runner's`. */
function isQuoteBoundary(line, index) {
  return index === 0 || /[\s:,[{]/.test(line[index - 1]);
}

/** Strips trailing YAML comments outside validly opened single- or double-quoted strings. */
function stripYamlComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote === "'") {
      if (ch === "'") {
        if (line[i + 1] === "'") i += 1;
        else quote = null;
      }
    } else if (quote === '"') {
      if (ch === "\\") i += 1;
      else if (ch === '"') quote = null;
    } else if ((ch === "'" || ch === '"') && isQuoteBoundary(line, i)) {
      quote = ch;
    } else if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

/** Reads a quoted YAML scalar starting at `start` (`"` or `'`). Returns `{ value, end, closed }`. */
function readQuotedScalar(str, start) {
  const quote = str[start];
  let i = start + 1;
  while (i < str.length) {
    if (quote === "'") {
      if (str[i] === "'") {
        if (str[i + 1] === "'") { i += 2; continue; }
        return { value: decodeYamlSingleQuoted(str.slice(start + 1, i)), end: i + 1, closed: true };
      }
    } else if (str[i] === "\\") {
      i += 2;
      continue;
    } else if (str[i] === '"') {
      return { value: decodeYamlDoubleQuoted(str.slice(start + 1, i)), end: i + 1, closed: true };
    }
    i += 1;
  }
  const raw = str.slice(start + 1);
  return {
    value: quote === '"' ? decodeYamlDoubleQuoted(raw) : decodeYamlSingleQuoted(raw),
    end: str.length,
    closed: false,
  };
}

/** Parses a single scalar (quoted or plain) at the start of `text` (trimmed). */
function parseScalarValue(text) {
  const trimmed = text.trim();
  if (!trimmed) return "";
  if (trimmed[0] === '"' || trimmed[0] === "'") {
    return readQuotedScalar(trimmed, 0).value.trim();
  }
  return trimmed;
}

/** Parses a YAML block-mapping key (`key: rest`, `"key": rest`, `'key': rest`) at column 0 of `text`, or returns null. */
function parseBlockMappingEntry(text) {
  if (!text) return null;
  if (text[0] === '"' || text[0] === "'") {
    const parsed = readQuotedScalar(text, 0);
    if (!parsed.closed) return null;
    let i = parsed.end;
    while (i < text.length && (text[i] === " " || text[i] === "\t")) i += 1;
    if (text[i] !== ":") return null;
    return { key: parsed.value, rest: text.slice(i + 1).trimStart() };
  }
  // Plain key ends at the first `:` followed by whitespace or end-of-line (never crossing flow delimiters).
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "{" || ch === "[" || ch === "}" || ch === "]") return null;
    if (ch === ":" && (i + 1 === text.length || text[i + 1] === " " || text[i + 1] === "\t")) {
      const key = text.slice(0, i).trim();
      if (!key) return null;
      return { key, rest: text.slice(i + 1).trimStart() };
    }
  }
  return null;
}

/** Feeds comment-stripped text from a YAML flow collection (`{ ... }` or `[ ... ]`) into `flowStack`, collecting any
 *  mapping values whose decoded key is `"uses"`. Quoted strings inside flow mappings (such as `run: "{ uses: 1 }"`)
 *  are consumed atomically and never mistaken for nested flow mappings. */
function feedFlowLine(line, flowStack, refs) {
  let i = 0;
  let lastWasQuoted = false;
  while (i < line.length) {
    while (i < line.length && (line[i] === " " || line[i] === "\t")) i += 1;
    if (i >= line.length) break;
    const ch = line[i];
    const top = flowStack[flowStack.length - 1];

    if (ch === "{") {
      if (top && top.type === "{" && top.expect === "value") {
        top.expect = "comma";
        top.keyIsUses = false;
      }
      flowStack.push({ type: "{", expect: "key", keyIsUses: false });
      i += 1;
      lastWasQuoted = false;
      continue;
    }
    if (ch === "[") {
      if (top && top.type === "{" && top.expect === "value") {
        top.expect = "comma";
        top.keyIsUses = false;
      }
      flowStack.push({ type: "[" });
      i += 1;
      lastWasQuoted = false;
      continue;
    }
    if (ch === "}" || ch === "]") {
      if (flowStack.length > 0) flowStack.pop();
      i += 1;
      lastWasQuoted = false;
      continue;
    }
    if (ch === ",") {
      if (top && top.type === "{") {
        top.expect = "key";
        top.keyIsUses = false;
      }
      i += 1;
      lastWasQuoted = false;
      continue;
    }
    if (ch === "?" && top && top.type === "{" && top.expect === "key" &&
        (i + 1 === line.length || /[\s"'[{]/.test(line[i + 1]))) {
      i += 1;
      lastWasQuoted = false;
      continue;
    }
    if (ch === ":" && (lastWasQuoted || i + 1 === line.length || /[\s,}\]]/.test(line[i + 1]))) {
      if (top && top.type === "{" && (top.expect === "colon" || top.expect === "key")) {
        top.expect = "value";
      }
      i += 1;
      lastWasQuoted = false;
      continue;
    }

    let value;
    if (ch === '"' || ch === "'") {
      const parsed = readQuotedScalar(line, i);
      value = parsed.value.trim();
      i = parsed.end;
      lastWasQuoted = true;
    } else {
      const start = i;
      while (i < line.length) {
        const c = line[i];
        if (c === "," || c === "}" || c === "]" || c === "{" || c === "[") break;
        if (c === ":" && (i + 1 === line.length || /[\s,}\]]/.test(line[i + 1]))) break;
        i += 1;
      }
      value = line.slice(start, i).trim();
      lastWasQuoted = false;
    }

    if (top && top.type === "{") {
      if (top.expect === "key") {
        top.keyIsUses = value === "uses";
        top.expect = "colon";
      } else if (top.expect === "value") {
        if (top.keyIsUses) refs.push(value);
        top.expect = "comma";
        top.keyIsUses = false;
      }
    }
  }
}

const BLOCK_SCALAR_HEADER = /^[|>](?:[+-]?\d*|\d*[+-]?)$/;

/** Non-local `uses:` references in a workflow or composite action YAML, ignoring comments and non-`uses` block or
 *  quoted scalars while catching quoted/escaped keys (`"\u0075ses"`, `"\x75ses"`), explicit keys (`? uses` / `: ...`),
 *  single- and multi-line flow mappings (`{ uses: ... }`), and `uses:` block scalars. */
export function externalUses(text) {
  const refs = [];
  const flowStack = [];
  let blockScalarIndent = null;
  let blockScalarIsUses = false;
  let blockScalarLines = [];
  let pendingUsesIndent = null;
  let pendingExplicitKeyCol = null;
  let explicitKeyCol = null;
  let explicitKeyIsUses = false;

  const flushBlockScalar = () => {
    if (blockScalarIsUses) {
      const value = blockScalarLines.filter(Boolean).join(" ").trim();
      if (value) refs.push(value);
    }
    blockScalarIndent = null;
    blockScalarIsUses = false;
    blockScalarLines = [];
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const indent = /^ */.exec(rawLine)[0].length;
    if (blockScalarIndent !== null) {
      if (rawLine.trim() === "") {
        if (blockScalarIsUses) blockScalarLines.push("");
        continue;
      }
      if (indent > blockScalarIndent) {
        if (blockScalarIsUses) blockScalarLines.push(rawLine.trim());
        continue;
      }
      flushBlockScalar();
    }

    const clean = stripYamlComment(rawLine);
    if (clean.trim() === "") continue;

    if (flowStack.length > 0) {
      feedFlowLine(clean, flowStack, refs);
      continue;
    }

    if (pendingExplicitKeyCol !== null) {
      if (indent > pendingExplicitKeyCol) {
        explicitKeyIsUses = parseScalarValue(clean) === "uses";
        explicitKeyCol = pendingExplicitKeyCol;
        pendingExplicitKeyCol = null;
        continue;
      }
      pendingExplicitKeyCol = null;
    }

    if (explicitKeyCol !== null) {
      const explicitVal = /^( *):(?:[ \t]+(.*)|[ \t]*)$/.exec(clean);
      if (explicitVal && explicitVal[1].length >= explicitKeyCol) {
        const valCol = explicitVal[1].length;
        const valRest = (explicitVal[2] ?? "").trim();
        const isUses = explicitKeyIsUses;
        explicitKeyCol = null;
        explicitKeyIsUses = false;
        if (BLOCK_SCALAR_HEADER.test(valRest)) {
          blockScalarIndent = valCol;
          blockScalarIsUses = isUses;
          blockScalarLines = [];
        } else if (valRest === "") {
          if (isUses) pendingUsesIndent = valCol;
        } else if (valRest[0] === "{" || valRest[0] === "[") {
          feedFlowLine(valRest, flowStack, refs);
        } else if (isUses) {
          refs.push(parseScalarValue(valRest));
        }
        continue;
      }
      if (indent < explicitKeyCol || /^ *- /.test(clean)) {
        explicitKeyCol = null;
        explicitKeyIsUses = false;
      }
    }

    if (pendingUsesIndent !== null) {
      if (indent > pendingUsesIndent) {
        refs.push(parseScalarValue(clean));
        pendingUsesIndent = null;
        continue;
      }
      pendingUsesIndent = null;
    }

    // Peel leading spaces and any `- ` block-sequence prefixes to locate the mapping item's column.
    const itemPrefix = /^(\s*(?:-\s+)*)/.exec(clean)[1];
    const itemCol = itemPrefix.length;
    const item = clean.slice(itemCol);
    if (!item) continue;

    // Flow mapping or sequence starting directly as a sequence item (e.g. `- { uses: ... }` or `- {\n ...`).
    if (item[0] === "{" || item[0] === "[") {
      feedFlowLine(item, flowStack, refs);
      continue;
    }

    // Explicit YAML block mapping key (`? uses` or `? "uses"` followed by `: value` on the next or same line).
    if (item === "?" || /^\?[ \t]+/.test(item)) {
      const afterQ = item.slice(1).trim();
      if (!afterQ) {
        pendingExplicitKeyCol = itemCol;
        continue;
      }
      const inlineExplicit = parseBlockMappingEntry(afterQ);
      if (inlineExplicit) {
        const isUses = inlineExplicit.key === "uses";
        if (BLOCK_SCALAR_HEADER.test(inlineExplicit.rest)) {
          blockScalarIndent = itemCol;
          blockScalarIsUses = isUses;
          blockScalarLines = [];
        } else if (inlineExplicit.rest === "") {
          if (isUses) pendingUsesIndent = itemCol;
        } else if (inlineExplicit.rest[0] === "{" || inlineExplicit.rest[0] === "[") {
          feedFlowLine(inlineExplicit.rest, flowStack, refs);
        } else if (isUses) {
          refs.push(parseScalarValue(inlineExplicit.rest));
        }
        continue;
      }
      explicitKeyCol = itemCol;
      explicitKeyIsUses = parseScalarValue(afterQ) === "uses";
      continue;
    }

    const entry = parseBlockMappingEntry(item);
    if (!entry) continue;

    const { key, rest } = entry;
    const isUses = key === "uses";

    if (BLOCK_SCALAR_HEADER.test(rest)) {
      // Use the key's column (after any `- ` sequence prefix) so a sibling `uses:` key on the same mapping item can
      // never be swallowed as part of a preceding `run: |` block scalar.
      blockScalarIndent = itemCol;
      blockScalarIsUses = isUses;
      blockScalarLines = [];
      continue;
    }
    if (rest === "") {
      if (isUses) pendingUsesIndent = itemCol;
      continue;
    }
    if (rest[0] === "{" || rest[0] === "[") {
      feedFlowLine(rest, flowStack, refs);
      continue;
    }
    if (isUses) {
      refs.push(parseScalarValue(rest));
    }
  }

  if (blockScalarIndent !== null) flushBlockScalar();
  return refs.filter((ref) => !isSafeLocalAction(ref));
}

/** Every external `uses:` reference in `text` that is not pinned to a full 40-char lowercase commit SHA. */
export function unpinnedUses(text) {
  return externalUses(text).filter((ref) => !FULL_SHA.test(ref));
}

function walkActionFiles(dirAbs, relPrefix, out) {
  for (const entry of readdirSync(dirAbs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const childRel = posix.join(relPrefix, entry.name);
    const childAbs = join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      walkActionFiles(childAbs, childRel, out);
    } else if (entry.isFile() && (entry.name === "action.yml" || entry.name === "action.yaml")) {
      out.push(childRel);
    }
  }
}

function listWorkflowAndActionFiles() {
  const files = [];
  const workflowsDir = join(root, ".github", "workflows");
  for (const name of readdirSync(workflowsDir).sort()) {
    if (name.endsWith(".yml") || name.endsWith(".yaml")) {
      files.push(posix.join(".github", "workflows", name));
    }
  }
  const actionsDir = join(root, ".github", "actions");
  if (existsSync(actionsDir)) {
    walkActionFiles(actionsDir, ".github/actions", files);
  }
  return files;
}

describe("GitHub Actions SHA pinning across all workflows and composite actions", () => {
  it("pins every external `uses:` in every workflow and composite action to a 40-char commit SHA", () => {
    const files = listWorkflowAndActionFiles();
    assert.ok(files.some((f) => f === ".github/workflows/ci.yml"), "found ci.yml");
    assert.ok(files.some((f) => f === ".github/workflows/warm-macos-cache.yml"), "found warm-macos-cache.yml");
    assert.ok(files.some((f) => f === ".github/workflows/win-secrets.yml"), "found win-secrets.yml");
    assert.ok(files.some((f) => f === ".github/actions/setup-workspace/action.yml"), "found setup-workspace action");
    let totalExternal = 0;
    const violations = [];
    for (const rel of files) {
      const text = readFileSync(join(root, rel), "utf8");
      const refs = externalUses(text);
      totalExternal += refs.length;
      for (const ref of refs) {
        if (!FULL_SHA.test(ref)) violations.push(`${rel}: ${ref}`);
      }
    }
    assert.ok(totalExternal > 0, "found external action references to check");
    assert.deepEqual(violations, [], "all external actions must be pinned to a full 40-char commit SHA");
  });

  it("rejects mutable tags, branches, short SHAs, uppercase SHAs, duplicate `@`, and unsafe local paths", () => {
    const sha = "3d3c42e5aac5ba805825da76410c181273ba90b1";
    const sample = [
      "# uses: foo/bar@v1",
      "steps:",
      "  - uses: ./.github/actions/setup-workspace",
      `  - uses: actions/checkout@${sha} # v7.0.1`,
      "  - uses: actions/checkout@v4",
      "  - uses: taiki-e/install-action@main",
      "  - uses: owner/repo@1234567",
      `  - uses: owner/repo@${"A".repeat(40)}`,
      `  - uses: actions/checkout@v4@${sha}`,
      "  - uses: ./../outside-action",
      "  - uses: .//double-slash-action",
      "  - uses: ././dot-segment-action",
    ].join("\n");
    assert.deepEqual(unpinnedUses(sample), [
      "actions/checkout@v4",
      "taiki-e/install-action@main",
      "owner/repo@1234567",
      `owner/repo@${"A".repeat(40)}`,
      `actions/checkout@v4@${sha}`,
      "./../outside-action",
      ".//double-slash-action",
      "././dot-segment-action",
    ]);
  });

  it("catches quoted, escaped, explicit, flow, multiline-flow, and block-scalar `uses` without false positives", () => {
    const sha = "3d3c42e5aac5ba805825da76410c181273ba90b1";
    const sample = [
      "steps:",
      '  - "uses": actions/checkout@v4',
      "  - 'uses': 'owner/quoted-single@v2'",
      '  - "uses" : "owner/spaced-colon@main" # inline comment',
      '  - "\\u0075ses": evil/unicodekey@v1',
      '  - "\\x75ses": evil/hexkey@v1',
      '  - "\\U00000075ses": evil/unicode8key@v1',
      `  - "uses": actions/checkout@${sha}`,
      "  - ? uses",
      "    : evil/explicit@v1",
      '  - ? "\\u0075ses"',
      '    : "evil/explicit-escaped@v1"',
      "  - { uses: actions/setup-node@v4 }",
      "  - { name: Checkout, uses: owner/flow-second@v3, with: { persist-credentials: false } }",
      '  - { name: QuotedFlow, "uses": "owner/flow-quoted@v1" }',
      '  - { "\\u0075ses": "evil/flow-unicode@v1" }',
      `  - { uses: actions/checkout@${sha} }`,
      "  - { uses: ./.github/actions/setup-workspace }",
      "  - { uses:",
      "      owner/flow-multiline-val@v4 }",
      "  - { name: x, uses:",
      "      owner/flow-multiline-second@v4 }",
      "  - {",
      "      uses:",
      `        actions/checkout@${sha},`,
      "    }",
      "  - {",
      "      name: MultiLineFlow,",
      "      uses: owner/multiline-flow@v5,",
      "    }",
      "  - uses: |-",
      "      owner/block-scalar@v6",
      "  - uses:",
      "      owner/next-line@v7",
      "  - name: Check the runner's cache # note, uses: fake/comment@v1",
      "    run: echo ok",
      `  - run: "node -e 'const x = { uses: 1 }'"`,
      `  - { name: SafeFlowRun, run: "node -e 'const x = { uses: 1 }'" }`,
      "  - name: Run shell script mentioning uses",
      "    run: |",
      "      echo 'uses: fake/ignored-inside-run@v1'",
      "      # uses: fake/comment-inside-run@v1",
      "  - run: |",
      "      echo ok",
      "    uses: owner/sibling-after-run@v8",
      "  - name: Inline comment with uses # uses: fake/inline-comment@v1",
      "    run: echo ok",
    ].join("\n");
    assert.deepEqual(unpinnedUses(sample), [
      "actions/checkout@v4",
      "owner/quoted-single@v2",
      "owner/spaced-colon@main",
      "evil/unicodekey@v1",
      "evil/hexkey@v1",
      "evil/unicode8key@v1",
      "evil/explicit@v1",
      "evil/explicit-escaped@v1",
      "actions/setup-node@v4",
      "owner/flow-second@v3",
      "owner/flow-quoted@v1",
      "evil/flow-unicode@v1",
      "owner/flow-multiline-val@v4",
      "owner/flow-multiline-second@v4",
      "owner/multiline-flow@v5",
      "owner/block-scalar@v6",
      "owner/next-line@v7",
      "owner/sibling-after-run@v8",
    ]);
  });
});
