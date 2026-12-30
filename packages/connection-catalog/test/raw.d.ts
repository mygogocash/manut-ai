// Vite's `?raw` import gives a file's text as written, so the tests can inspect `src/catalog.json` as raw text
// without needing Node's `fs` types in this browser-compatible package.
declare module "*?raw" {
  const text: string;
  export default text;
}
