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
const BLOCK_SCALAR_HEADER = /^[|>](?:[+-]?\d*|\d*[+-]?)$/;
const YAML_PROP = /^(?:!<[^>\r\n]+>|![^\s,[\]{}]*|&[^\s,[\]{}]+)(?:[ \t]+|$)/;

/** True only for clean relative local action paths (`./dir/sub`) with no traversal (`..`), `.` segment, or `//`. */
function isSafeLocalAction(ref) {
  if (!SAFE_LOCAL_ACTION.test(ref)) return false;
  const segments = ref.split("/").slice(1);
  return !segments.includes("..") && !segments.includes(".");
}

/** Strips leading YAML node properties (tags like `!!str`, `!<tag:yaml.org,2002:str>`, and anchors like `&a`) in any order. */
function stripYamlProperties(text) {
  let rest = text.trimStart();
  while (rest) {
    const match = YAML_PROP.exec(rest);
    if (!match) break;
    rest = rest.slice(match[0].length).trimStart();
  }
  return rest;
}

/** True when `raw` ends with an odd number of backslashes (YAML double-quoted escaped line break). */
function hasTrailingEscapedNewline(raw) {
  let count = 0;
  for (let i = raw.length - 1; i >= 0 && raw[i] === "\\"; i -= 1) count += 1;
  return count % 2 === 1;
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

/** Reads a quoted YAML scalar starting at `start` (`"` or `'`). Returns `{ raw, value, end, closed }`. */
function readQuotedScalar(str, start) {
  const quote = str[start];
  let i = start + 1;
  while (i < str.length) {
    if (quote === "'") {
      if (str[i] === "'") {
        if (str[i + 1] === "'") { i += 2; continue; }
        const raw = str.slice(start + 1, i);
        return { raw, value: decodeYamlSingleQuoted(raw), end: i + 1, closed: true };
      }
    } else if (str[i] === "\\") {
      i += 2;
      continue;
    } else if (str[i] === '"') {
      const raw = str.slice(start + 1, i);
      return { raw, value: decodeYamlDoubleQuoted(raw), end: i + 1, closed: true };
    }
    i += 1;
  }
  const raw = str.slice(start + 1);
  return {
    raw,
    value: quote === '"' ? decodeYamlDoubleQuoted(raw) : decodeYamlSingleQuoted(raw),
    end: str.length,
    closed: false,
  };
}

/** Continues an unclosed multiline quoted scalar on `rawLine` (called BEFORE comment stripping so `#` inside the
 *  multiline string stays intact). Returns `{ closed, value, rest }` when closed, or `{ closed: false }` otherwise. */
function continueQuotedLine(state, rawLine) {
  const content = state.escapedNewline ? rawLine.replace(/^[ \t]+/, "") : rawLine;
  const quote = state.quote;
  let i = 0;
  while (i < content.length) {
    if (quote === "'") {
      if (content[i] === "'") {
        if (content[i + 1] === "'") { i += 2; continue; }
        const chunk = content.slice(0, i);
        const joined = state.escapedNewline ? state.buf + chunk : `${state.buf} ${chunk.trimStart()}`;
        return { closed: true, value: decodeYamlSingleQuoted(joined), rest: content.slice(i + 1) };
      }
    } else if (content[i] === "\\") {
      i += 2;
      continue;
    } else if (content[i] === '"') {
      const chunk = content.slice(0, i);
      const joined = state.escapedNewline ? state.buf + chunk : `${state.buf} ${chunk.trimStart()}`;
      return { closed: true, value: decodeYamlDoubleQuoted(joined), rest: content.slice(i + 1) };
    }
    i += 1;
  }
  const trimmed = content.trimStart();
  if (quote === '"' && hasTrailingEscapedNewline(content)) {
    const withoutSlash = (state.escapedNewline ? content : trimmed).slice(0, -1);
    state.buf = state.escapedNewline ? state.buf + withoutSlash : `${state.buf} ${withoutSlash}`;
    state.escapedNewline = true;
  } else {
    state.buf = state.escapedNewline ? state.buf + content : `${state.buf} ${trimmed}`;
    state.escapedNewline = false;
  }
  return { closed: false };
}

/** Creates an initial open-quote state from an unclosed first-line `raw` scalar body. */
function openQuotedState(quote, raw, extra = {}) {
  if (quote === '"' && hasTrailingEscapedNewline(raw)) {
    return { quote, buf: raw.slice(0, -1), escapedNewline: true, ...extra };
  }
  return { quote, buf: raw, escapedNewline: false, ...extra };
}

/** Parses a single-line scalar (quoted or plain, after stripping YAML tags/anchors). */
function parseScalarValue(text) {
  const stripped = stripYamlProperties(text).trim();
  if (!stripped) return "";
  if (stripped[0] === '"' || stripped[0] === "'") {
    return readQuotedScalar(stripped, 0).value.trim();
  }
  return stripped;
}

/** Parses a YAML block-mapping entry (`key: rest`, `!!str key: rest`, `"key": rest`, `'key': rest`) at column 0 of
 *  `text`, or returns null. Trims `rest` so block-scalar headers with trailing comments/spaces match cleanly. */
function parseBlockMappingEntry(text) {
  const stripped = stripYamlProperties(text);
  if (!stripped) return null;
  if (stripped[0] === '"' || stripped[0] === "'") {
    const parsed = readQuotedScalar(stripped, 0);
    if (!parsed.closed) return null;
    let i = parsed.end;
    while (i < stripped.length && (stripped[i] === " " || stripped[i] === "\t")) i += 1;
    if (stripped[i] !== ":") return null;
    return { key: parsed.value, rest: stripped.slice(i + 1).trim() };
  }
  // Plain key ends at the first `:` followed by whitespace or end-of-line (never crossing flow delimiters).
  for (let i = 0; i < stripped.length; i += 1) {
    const ch = stripped[i];
    if (ch === "{" || ch === "[" || ch === "}" || ch === "]") return null;
    if (ch === ":" && (i + 1 === stripped.length || stripped[i + 1] === " " || stripped[i + 1] === "\t")) {
      const key = stripped.slice(0, i).trim();
      if (!key) return null;
      return { key, rest: stripped.slice(i + 1).trim() };
    }
  }
  return null;
}

/** Delivers one parsed scalar value to the current flow container (`{` mapping or `[` single-pair sequence entry). */
function deliverFlowScalar(top, value, refs) {
  if (!top) return;
  if (top.type === "{") {
    if (top.expect === "key") {
      top.keyIsUses = value === "uses";
      top.expect = "colon";
    } else if (top.expect === "value") {
      if (top.keyIsUses) refs.push(value);
      top.expect = "comma";
      top.keyIsUses = false;
    }
  } else if (top.type === "[") {
    if (top.expect === "entry") {
      top.pendingKeyIsUses = value === "uses";
      top.expect = "afterScalar";
    } else if (top.expect === "pairValue") {
      if (top.pendingKeyIsUses) refs.push(value);
      top.pendingKeyIsUses = false;
      top.expect = "afterPair";
    }
  }
}

/** Feeds text from a YAML flow collection (`{ ... }` or `[ ... ]`) into `flowState`, persisting open quotes across
 *  lines and supporting implicit single-pair mappings inside `[` frames (`[ uses: ... ]`), YAML tags/anchors, and
 *  quoted strings containing braces (`{ run: "echo }\n", uses: ... }`). */
function feedFlowLine(rawLine, flowState, refs) {
  let line;
  let lastWasQuoted = false;
  if (flowState.openQuote !== null) {
    const cont = continueQuotedLine(flowState.openQuote, rawLine);
    if (!cont.closed) return;
    const top = flowState.stack[flowState.stack.length - 1];
    deliverFlowScalar(top, cont.value.trim(), refs);
    flowState.openQuote = null;
    lastWasQuoted = true;
    line = stripYamlComment(cont.rest);
  } else {
    line = stripYamlComment(rawLine);
  }

  let i = 0;
  while (i < line.length) {
    while (i < line.length && (line[i] === " " || line[i] === "\t")) i += 1;
    if (i >= line.length) break;
    const ch = line[i];
    const top = flowState.stack[flowState.stack.length - 1];

    if (ch === "{") {
      if (top && top.type === "{" && top.expect === "value") {
        top.expect = "comma";
        top.keyIsUses = false;
      } else if (top && top.type === "[") {
        top.expect = "afterPair";
        top.pendingKeyIsUses = false;
      }
      flowState.stack.push({ type: "{", expect: "key", keyIsUses: false });
      i += 1;
      lastWasQuoted = false;
      continue;
    }
    if (ch === "[") {
      if (top && top.type === "{" && top.expect === "value") {
        top.expect = "comma";
        top.keyIsUses = false;
      } else if (top && top.type === "[") {
        top.expect = "afterPair";
        top.pendingKeyIsUses = false;
      }
      flowState.stack.push({ type: "[", expect: "entry", pendingKeyIsUses: false });
      i += 1;
      lastWasQuoted = false;
      continue;
    }
    if (ch === "}" || ch === "]") {
      if (flowState.stack.length > 0) flowState.stack.pop();
      i += 1;
      lastWasQuoted = false;
      continue;
    }
    if (ch === ",") {
      if (top && top.type === "{") {
        top.expect = "key";
        top.keyIsUses = false;
      } else if (top && top.type === "[") {
        top.expect = "entry";
        top.pendingKeyIsUses = false;
      }
      i += 1;
      lastWasQuoted = false;
      continue;
    }
    if (ch === "?" && top &&
        ((top.type === "{" && top.expect === "key") || (top.type === "[" && top.expect === "entry")) &&
        (i + 1 === line.length || /[\s"'[{!&]/.test(line[i + 1]))) {
      i += 1;
      lastWasQuoted = false;
      continue;
    }
    if (ch === ":" && (lastWasQuoted || i + 1 === line.length || /[\s,}\]]/.test(line[i + 1]))) {
      if (top && top.type === "{" && (top.expect === "colon" || top.expect === "key")) {
        top.expect = "value";
      } else if (top && top.type === "[" && (top.expect === "afterScalar" || top.expect === "entry")) {
        top.expect = "pairValue";
      }
      i += 1;
      lastWasQuoted = false;
      continue;
    }
    // Skip leading YAML tags (`!!str`, `!<tag:...>`, `!foo`) and anchors (`&a`) without altering container state.
    if (ch === "!" && line[i + 1] === "<") {
      const endTag = line.indexOf(">", i + 2);
      if (endTag !== -1) { i = endTag + 1; lastWasQuoted = false; continue; }
    }
    if (ch === "!" || ch === "&") {
      while (i < line.length && !/[\s,[\]{}]/.test(line[i])) i += 1;
      lastWasQuoted = false;
      continue;
    }

    let value;
    if (ch === '"' || ch === "'") {
      const parsed = readQuotedScalar(line, i);
      if (!parsed.closed) {
        // Re-read from rawLine so an unclosed multiline string preserves any `#` text on its opening line.
        const rawStart = rawLine.indexOf(line.slice(i));
        const rawBody = rawStart >= 0 ? rawLine.slice(rawStart + 1) : parsed.raw;
        flowState.openQuote = openQuotedState(ch, rawBody);
        return;
      }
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

    deliverFlowScalar(top, value, refs);
  }
}

/** Non-local `uses:` references in a workflow or composite action YAML, ignoring comments and non-`uses` block or
 *  quoted scalars while catching quoted/escaped keys (`"\u0075ses"`, `"\x75ses"`), YAML tags/anchors (`!!str uses:`,
 *  `!<tag:yaml.org,2002:str> uses:`, `&a uses:`), explicit keys (`? uses`, `? >-`, `? "u\\\n ses"`), flow mappings,
 *  flow-sequence single-pair mappings (`[ uses: ... ]`), multiline flow quotes, and `uses:` block scalars. */
export function externalUses(text) {
  const refs = [];
  const flowState = { stack: [], openQuote: null };
  let blockScalarIndent = null;
  let blockScalarIsUses = false;
  let blockScalarLines = [];
  let blockOpenQuote = null;
  let pendingUsesIndent = null;
  let explicitKey = null;

  const flushBlockScalar = () => {
    if (blockScalarIsUses) {
      const value = blockScalarLines.filter(Boolean).join(" ").trim();
      if (value) refs.push(value);
    }
    blockScalarIndent = null;
    blockScalarIsUses = false;
    blockScalarLines = [];
  };

  const assignMappingValue = (isUses, valCol, rest, rawLine) => {
    const cleanRest = rest.trim();
    const unwrapped = stripYamlProperties(cleanRest);
    if (BLOCK_SCALAR_HEADER.test(unwrapped)) {
      blockScalarIndent = valCol;
      blockScalarIsUses = isUses;
      blockScalarLines = [];
      return;
    }
    if (cleanRest === "") {
      if (isUses) pendingUsesIndent = valCol;
      return;
    }
    if (unwrapped[0] === "{" || unwrapped[0] === "[") {
      feedFlowLine(unwrapped, flowState, refs);
      return;
    }
    if (unwrapped[0] === '"' || unwrapped[0] === "'") {
      const parsed = readQuotedScalar(unwrapped, 0);
      if (!parsed.closed) {
        const idx = rawLine.indexOf(unwrapped);
        const rawBody = idx >= 0 ? rawLine.slice(idx + 1) : parsed.raw;
        blockOpenQuote = openQuotedState(unwrapped[0], rawBody, { isUses });
        return;
      }
      if (isUses) refs.push(parsed.value.trim());
      return;
    }
    if (isUses) refs.push(unwrapped);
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

    if (blockOpenQuote !== null) {
      const cont = continueQuotedLine(blockOpenQuote, rawLine);
      if (cont.closed) {
        if (blockOpenQuote.isUses) refs.push(cont.value.trim());
        blockOpenQuote = null;
      }
      continue;
    }

    if (flowState.stack.length > 0) {
      if (flowState.openQuote !== null) {
        feedFlowLine(rawLine, flowState, refs);
        continue;
      }
      if (stripYamlComment(rawLine).trim() === "") continue;
      feedFlowLine(rawLine, flowState, refs);
      continue;
    }

    if (explicitKey && explicitKey.mode === "quoted") {
      const cont = continueQuotedLine(explicitKey.quoteState, rawLine);
      if (cont.closed) {
        explicitKey.isUses = cont.value.trim() === "uses";
        explicitKey.mode = "ready";
      }
      continue;
    }

    if (explicitKey && explicitKey.mode === "blockScalar") {
      if (rawLine.trim() === "") {
        explicitKey.parts.push("");
        continue;
      }
      if (indent > explicitKey.col) {
        explicitKey.parts.push(rawLine.trim());
        continue;
      }
      explicitKey.isUses = explicitKey.parts.filter(Boolean).join(" ").trim() === "uses";
      explicitKey.mode = "ready";
    }

    const clean = stripYamlComment(rawLine);
    if (clean.trim() === "") continue;

    if (explicitKey && explicitKey.mode === "collect") {
      if (indent > explicitKey.col) {
        const lineKey = stripYamlProperties(clean.trim());
        if (BLOCK_SCALAR_HEADER.test(lineKey)) {
          explicitKey.mode = "blockScalar";
          explicitKey.parts = [];
          continue;
        }
        if (lineKey[0] === '"' || lineKey[0] === "'") {
          const parsed = readQuotedScalar(lineKey, 0);
          if (!parsed.closed) {
            const idx = rawLine.indexOf(lineKey);
            const rawBody = idx >= 0 ? rawLine.slice(idx + 1) : parsed.raw;
            explicitKey.mode = "quoted";
            explicitKey.quoteState = openQuotedState(lineKey[0], rawBody);
            continue;
          }
          explicitKey.isUses = parsed.value.trim() === "uses";
          explicitKey.mode = "ready";
          continue;
        }
        if (lineKey) {
          explicitKey.isUses = lineKey === "uses";
          explicitKey.mode = "ready";
        }
        continue;
      }
      explicitKey.mode = "ready";
    }

    if (explicitKey && explicitKey.mode === "ready") {
      const explicitVal = /^( *):(?:[ \t]+(.*)|[ \t]*)$/.exec(clean);
      if (explicitVal && explicitVal[1].length >= explicitKey.col) {
        const valCol = explicitVal[1].length;
        const valRest = (explicitVal[2] ?? "").trim();
        const isUses = explicitKey.isUses;
        explicitKey = null;
        assignMappingValue(isUses, valCol, valRest, rawLine);
        continue;
      }
      if (indent < explicitKey.col || /^ *- /.test(clean)) {
        explicitKey = null;
      }
    }

    if (pendingUsesIndent !== null) {
      if (indent > pendingUsesIndent) {
        assignMappingValue(true, pendingUsesIndent, clean.trim(), rawLine);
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
      feedFlowLine(item, flowState, refs);
      continue;
    }

    // Explicit YAML block mapping key (`? uses`, `? !!str uses`, `? >-`, `? "u\\\n ses"`).
    if (item === "?" || /^\?[ \t]+/.test(item)) {
      const afterQ = stripYamlProperties(item.slice(1).trim());
      if (!afterQ) {
        explicitKey = { col: itemCol, mode: "collect", parts: [], isUses: false };
        continue;
      }
      if (BLOCK_SCALAR_HEADER.test(afterQ)) {
        explicitKey = { col: itemCol, mode: "blockScalar", parts: [], isUses: false };
        continue;
      }
      if (afterQ[0] === '"' || afterQ[0] === "'") {
        const parsed = readQuotedScalar(afterQ, 0);
        if (!parsed.closed) {
          const idx = rawLine.indexOf(afterQ);
          const rawBody = idx >= 0 ? rawLine.slice(idx + 1) : parsed.raw;
          explicitKey = { col: itemCol, mode: "quoted", quoteState: openQuotedState(afterQ[0], rawBody), isUses: false };
          continue;
        }
        let j = parsed.end;
        while (j < afterQ.length && (afterQ[j] === " " || afterQ[j] === "\t")) j += 1;
        if (afterQ[j] === ":") {
          assignMappingValue(parsed.value === "uses", itemCol, afterQ.slice(j + 1).trim(), rawLine);
          continue;
        }
        explicitKey = { col: itemCol, mode: "ready", isUses: parsed.value.trim() === "uses" };
        continue;
      }
      const inlineExplicit = parseBlockMappingEntry(afterQ);
      if (inlineExplicit) {
        assignMappingValue(inlineExplicit.key === "uses", itemCol, inlineExplicit.rest, rawLine);
        continue;
      }
      explicitKey = { col: itemCol, mode: "ready", isUses: parseScalarValue(afterQ) === "uses" };
      continue;
    }

    const entry = parseBlockMappingEntry(item);
    if (!entry) continue;

    // Use the key's column (after any `- ` sequence prefix) so a sibling `uses:` key on the same mapping item can
    // never be swallowed as part of a preceding `run: |` block scalar.
    assignMappingValue(entry.key === "uses", itemCol, entry.rest, rawLine);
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

  it("handles block-scalar header comments/spaces, flow-sequence pairs, multiline flow quotes, YAML tags/anchors, and multiline explicit keys", () => {
    const sha = "3d3c42e5aac5ba805825da76410c181273ba90b1";
    const sample = [
      "steps:",
      "  - name: Block scalar with trailing comment",
      "    run: | # comment",
      "      uses: fake/inside-run-comment@v1",
      "  - name: Block scalar with trailing spaces",
      "    run: |   ",
      "      uses: fake/inside-run-spaces@v1",
      "  - name: Folded indented block scalar with comment",
      "    run: >2- # folded",
      "      uses: fake/inside-run-folded@v1",
      "  - uses: |- # pinned",
      `      actions/checkout@${sha}`,
      "  - uses: |- # unpinned",
      "      evil/block-comment-unpinned@v1",
      "  - name: \"line1",
      "      uses: fake/inside-multiline-name@v1\"",
      "    run: echo ok",
      "  - { run: \"echo hi",
      "      } \", uses: evil/break-flow-brace@v1 }",
      "  - !!str uses: evil/tag-plain@v1",
      '  - !!str "uses": evil/tag-quoted@v1',
      "  - !<tag:yaml.org,2002:str> uses: evil/tag-verbatim@v1",
      "  - &a uses: evil/anchor-plain@v1",
      "  - ? !!str uses",
      "    : evil/explicit-tag@v1",
      "  - ? &b uses",
      "    : evil/explicit-anchor@v1",
      "  - ? &c",
      "      uses",
      "    : evil/explicit-anchor-nextline@v1",
      "  - { !!str uses: evil/flow-tag@v1 }",
      "  - { &d uses: evil/flow-anchor@v1 }",
      "  - ? >-",
      "      uses",
      "    : evil/explicit-block-key@v1",
      "  - ? |-",
      "      uses",
      "    : evil/explicit-literal-key@v1",
      '  - ? "u\\',
      '      ses"',
      "    : evil/explicit-folded-key@v1",
      "jobs:",
      "  a:",
      "    steps: [ uses: evil/flow-seq@v1 ]",
      "  b:",
      "    steps: [",
      "      uses: evil/flow-seq-multi@v1",
      "    ]",
      "  c:",
      '    steps: [ "\\u0075ses": evil/flow-seq-esc@v1 ]',
    ].join("\n");
    assert.deepEqual(unpinnedUses(sample), [
      "evil/block-comment-unpinned@v1",
      "evil/break-flow-brace@v1",
      "evil/tag-plain@v1",
      "evil/tag-quoted@v1",
      "evil/tag-verbatim@v1",
      "evil/anchor-plain@v1",
      "evil/explicit-tag@v1",
      "evil/explicit-anchor@v1",
      "evil/explicit-anchor-nextline@v1",
      "evil/flow-tag@v1",
      "evil/flow-anchor@v1",
      "evil/explicit-block-key@v1",
      "evil/explicit-literal-key@v1",
      "evil/explicit-folded-key@v1",
      "evil/flow-seq@v1",
      "evil/flow-seq-multi@v1",
      "evil/flow-seq-esc@v1",
    ]);
  });
});
