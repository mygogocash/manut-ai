// Lightweight, read-only syntax tokenization over the app's lazy Lezer language packs.
// Produces pure token arrays with zero CodeMirror DOM overhead so chat code cards can stay
// fast in Desktop, Web, Phone, SSR, and jsdom while reusing the exact installed parsers.
import type { LanguageSupport } from "@codemirror/language";
import { languageTargetForFence, loadLanguageSupport, loadedLanguageSupport } from "./languages";

export type TokenRole = "kw" | "str" | "num" | "com" | "fn" | "type" | "op";

export interface HighlightToken {
  readonly text: string;
  readonly role?: TokenRole;
}

/** Skip syntax parsing above this size so huge pasted dumps never stall timeline scroll. */
export const MAX_HIGHLIGHT_CHARS = 100_000;

const KEYWORDS = new Set([
  "as", "async", "await", "break", "case", "catch", "class", "const", "continue", "crate",
  "def", "default", "delete", "do", "elif", "else", "enum", "except", "export", "extends",
  "false", "finally", "fn", "for", "from", "function", "if", "impl", "import", "in",
  "instanceof", "interface", "is", "lambda", "let", "loop", "match", "mod", "mut", "new",
  "none", "None", "not", "null", "or", "pass", "pub", "raise", "return", "self", "Self",
  "static", "struct", "super", "switch", "this", "throw", "trait", "true", "True", "False",
  "try", "type", "typeof", "undefined", "unsafe", "use", "var", "void", "where", "while",
  "with", "yield", "and", "and_eq", "extern", "implements", "namespace", "override", "private",
  "protected", "public", "readonly", "require", "satisfies", "declare", "keyof", "infer",
]);

const COMMENT_NODES = new Set(["LineComment", "BlockComment", "Comment"]);
const STRING_NODES = new Set([
  "String", "RawString", "Char", "TemplateString", "Escape", "AttributeValue", "FormatString",
  "RegExp", "URL", "LinkMark",
]);
const NUMBER_NODES = new Set(["Number", "Integer", "Float", "Unit", "ColorLiteral"]);
const TYPE_NODES = new Set(["TypeName", "TypeIdentifier", "TagName", "ScopedTypeIdentifier", "ClassName", "PropertyName", "AttributeName", "ValueName"]);
const FN_NODES = new Set(["VariableDefinition", "PropertyDefinition", "FunctionName", "CallExpression"]);
const OP_NODES = new Set(["Equals", "CompareOp", "ArithOp", "LogicOp", "BitOp", "UpdateOp", "Arrow", "FatArrow", "Spread", "Bang"]);
const LITERAL_NODES = new Set(["Boolean", "BooleanLiteral", "Null", "True", "False", "None", "Self"]);

function roleForNode(name: string, parentName: string, slice: string): TokenRole | undefined {
  if (COMMENT_NODES.has(name)) return "com";
  if (STRING_NODES.has(name)) return "str";
  if (NUMBER_NODES.has(name)) return "num";
  if (LITERAL_NODES.has(name)) return "kw";
  if (TYPE_NODES.has(name)) return "type";
  if (OP_NODES.has(name)) return "op";
  if (name === "VariableName" && (parentName === "CallExpression" || parentName === "MemberExpression")) return "fn";
  if (FN_NODES.has(name) && name !== "CallExpression") return "fn";
  if (name === "Identifier" && (parentName === "FunctionDefinition" || parentName === "CallExpression")) return "fn";
  if (name === "HeadingMark" || name === "HeaderMark" || name === "StrongEmphasis" || name === "Emphasis") return "kw";
  if (name === "InlineCode") return "str";
  if (name === "Keyword" || KEYWORDS.has(name)) return "kw";
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(slice) && KEYWORDS.has(slice) && (name === slice || name === "Keyword")) return "kw";
  return undefined;
}

function pushToken(out: HighlightToken[], text: string, role?: TokenRole): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.role === role) {
    out[out.length - 1] = role ? { text: last.text + text, role } : { text: last.text + text };
    return;
  }
  out.push(role ? { text, role } : { text });
}

function tokenizeWithSupport(code: string, support: LanguageSupport): readonly HighlightToken[] {
  const tree = support.language.parser.parse(code);
  const out: HighlightToken[] = [];
  let cursorPos = 0;

  const walk = (node: ReturnType<typeof tree.cursor>["node"], inheritedRole: TokenRole | undefined, parentName: string): void => {
    const start = node.from;
    const end = node.to;
    if (start >= end || start < cursorPos) return;
    if (start > cursorPos) {
      pushToken(out, code.slice(cursorPos, start), inheritedRole);
      cursorPos = start;
    }

    const name = node.type.name;
    const slice = end - start <= 32 ? code.slice(start, end) : "";
    const ownRole = roleForNode(name, parentName, slice);
    const activeRole = ownRole ?? inheritedRole;

    // Treat comments and plain strings as atomic spans so nested escape/URL tokens keep one cohesive color.
    if (COMMENT_NODES.has(name) || name === "String" || name === "RawString" || name === "Char" || name === "AttributeValue") {
      pushToken(out, code.slice(start, end), activeRole);
      cursorPos = end;
      return;
    }

    const firstChild = node.firstChild;
    if (!firstChild) {
      pushToken(out, code.slice(start, end), activeRole);
      cursorPos = end;
      return;
    }

    // Template strings contain interpolations (`${expr}`): keep literal segments as strings while resetting role inside expressions.
    let child = firstChild;
    while (child) {
      if (child.from > cursorPos) {
        pushToken(out, code.slice(cursorPos, child.from), name === "TemplateString" ? "str" : inheritedRole);
        cursorPos = child.from;
      }
      const childRole =
        name === "TemplateString"
          ? child.type.name === "InterpolationStart" || child.type.name === "InterpolationEnd"
            ? "op"
            : undefined
          : ownRole === "fn"
            ? undefined
            : activeRole;
      walk(child, childRole, name);
      if (!child.nextSibling) break;
      child = child.nextSibling;
    }

    if (end > cursorPos) {
      pushToken(out, code.slice(cursorPos, end), name === "TemplateString" ? "str" : inheritedRole);
      cursorPos = end;
    }
  };

  walk(tree.topNode, undefined, "");
  if (cursorPos < code.length) {
    pushToken(out, code.slice(cursorPos), undefined);
  }
  return out;
}

/** Synchronously highlights code only when its language pack is already cached in memory. */
export function highlightCodeSync(code: string, fence: string | null): readonly HighlightToken[] | null {
  if (!code || code.length > MAX_HIGHLIGHT_CHARS) return null;
  const target = languageTargetForFence(fence);
  if (!target) return null;
  const support = loadedLanguageSupport(target.path);
  if (!support) return null;
  return tokenizeWithSupport(code, support);
}

/** Lazily loads the language pack (sharing cache with CodeMirror) and returns pure syntax highlight tokens. */
export async function highlightCode(code: string, fence: string | null): Promise<readonly HighlightToken[] | null> {
  if (!code || code.length > MAX_HIGHLIGHT_CHARS) return null;
  const target = languageTargetForFence(fence);
  if (!target) return null;
  const support = await loadLanguageSupport(target.path);
  if (!support) return null;
  return tokenizeWithSupport(code, support);
}
