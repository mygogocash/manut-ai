// A small brace-aware stylesheet reader for @manut/ui-kit's tests (controls.test.ts and hoverHygiene.test.ts): parses
// plain CSS rules inside or outside at-rules such as @media (hover: hover) so assertions never break on nested braces.

export interface CssDecl {
  prop: string;
  value: string;
}

export interface CssRule {
  /** The enclosing at-rule headers, outermost first. */
  at: string[];
  selector: string;
  decls: CssDecl[];
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** Splits a comma-separated selector list while ignoring commas inside parentheses or brackets (for example :not(a, b)). */
export function splitSelectors(selector: string): string[] {
  const out: string[] = [];
  let paren = 0;
  let bracket = 0;
  let start = 0;
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i];
    if (c === "(") paren++;
    else if (c === ")") paren--;
    else if (c === "[") bracket++;
    else if (c === "]") bracket--;
    else if (c === "," && paren === 0 && bracket === 0) {
      out.push(selector.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(selector.slice(start).trim());
  return out.filter(Boolean);
}

function declarations(body: string): CssDecl[] {
  const out: CssDecl[] = [];
  let depth = 0;
  let start = 0;
  const push = (end: number) => {
    const d = body.slice(start, end);
    const colon = d.indexOf(":");
    if (colon > 0) out.push({ prop: squash(d.slice(0, colon)).toLowerCase(), value: squash(d.slice(colon + 1)) });
  };
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === ";" && depth === 0) {
      push(i);
      start = i + 1;
    }
  }
  push(body.length);
  return out;
}

/** Walks plain CSS (no nesting outside at-rules) and returns every rule with its enclosing at-rules and declarations. */
export function parseCss(css: string): CssRule[] {
  const out: CssRule[] = [];
  const walk = (src: string, at: string[]) => {
    let start = 0;
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (c === ";") start = i + 1;
      if (c !== "{") continue;
      const head = squash(src.slice(start, i));
      let depth = 0;
      let end = i;
      for (; end < src.length; end++) {
        if (src[end] === "{") depth++;
        else if (src[end] === "}" && --depth === 0) break;
      }
      if (end >= src.length) throw new Error(`unclosed brace near ${head}`);
      const body = src.slice(i + 1, end);
      if (/^@(?:-webkit-)?keyframes\b/.test(head)) {
        // Keyframes hold percentage stops rather than element rules.
      } else if (head.startsWith("@")) {
        walk(body, [...at, head]);
      } else {
        out.push({ at, selector: head, decls: declarations(body) });
      }
      i = end;
      start = end + 1;
    }
  };
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ""), []);
  return out;
}
