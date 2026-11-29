// macOS 11's WKWebView cannot parse lookbehind, even in code that would never execute on that Mac.
export function assertNoLookbehind(chunks: readonly { fileName: string; code: string }[]): void {
  if (!chunks.length) throw new Error("No built JavaScript chunks were checked");
  for (const chunk of chunks) {
    for (const token of ["(?<=", "(?<!"]) {
      if (chunk.code.includes(token)) throw new Error(`RegExp lookbehind in built chunk ${chunk.fileName}`);
    }
  }
}
