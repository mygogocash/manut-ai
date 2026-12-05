// Test helper: the text a server-rendered string says once its tags are gone. It scans for `<` and the next `>` with
// indexOf and never uses a pattern to remove markup, because a pattern that strips tags in one pass can leave `<script`
// behind in what it returns (CodeQL alert 64, js/incomplete-multi-character-sanitization). It is for reading what a test
// rendered, never for making markup safe, and it does the same as `html.replace(/<[^>]*>/g, with)`: each tag, from a `<` to
// the first `>` after it, becomes `with`, and a `<` that no `>` follows stays as it is.
export function withoutTags(html: string, instead = " "): string {
  let out = "";
  let from = 0;
  for (;;) {
    const open = html.indexOf("<", from);
    const close = open < 0 ? -1 : html.indexOf(">", open + 1);
    if (close < 0) return out + html.slice(from);
    out += html.slice(from, open) + instead;
    from = close + 1;
  }
}
