// The words a person reads in HTML a test drew with react-dom/server. The unit tests run in node, where there is no DOM to ask for
// `textContent`, so they took tags and comments out with a regular expression. A regular expression that does it in one pass can
// leave one behind: `<!<!-- a -->-- b -->` comes out as `<!-- b -->`, and a `<script` that never closes is not matched at all.
// CodeQL reports both (`js/incomplete-multi-character-sanitization` and `js/bad-tag-filter`, item 203), and a test that reads
// HTML is better for a reader that cannot be fooled by it. These two read the text once, from left to right.

/** `html` with each tag, a comment included, replaced by `gap`. A tag runs from its `<` to the next `>` (a comment, to its own
 *  `-->`), a `<` inside it is part of it, and one that never closes runs to the end, as a browser reads it. What comes back holds
 *  no `<`, so what one tag cuts in two never joins into another. react-dom writes a `<` in text as `&lt;`, so a bare one starts a
 *  tag. */
export function withoutTags(html: string, gap = ""): string {
  let out = "";
  let from = 0;
  for (let open = html.indexOf("<"); open !== -1; open = html.indexOf("<", from)) {
    out += html.slice(from, open) + gap;
    const comment = html.startsWith("<!--", open);
    const close = comment ? html.indexOf("-->", open + 4) : html.indexOf(">", open + 1);
    if (close === -1) return out;
    from = close + (comment ? 3 : 1);
  }
  return out + html.slice(from);
}

/** `text` with every `<!-- ... -->` comment taken out, one that spans lines too, and its tags and words left as they are, where
 *  `withoutTags` would also take the tags out. A comment that never closes runs to the end. It is taken out again until none is
 *  left, so a comment cut in two by another (`<!<!-- a -->-- b -->`) does not come out as a new one. */
export function withoutComments(text: string): string {
  let out = text;
  for (let before = ""; before !== out; ) {
    before = out;
    out = dropComments(out);
  }
  return out;
}

function dropComments(text: string): string {
  let out = "";
  let from = 0;
  for (let open = text.indexOf("<!--"); open !== -1; open = text.indexOf("<!--", from)) {
    out += text.slice(from, open);
    const close = text.indexOf("-->", open + 4);
    if (close === -1) return out;
    from = close + 3;
  }
  return out + text.slice(from);
}
