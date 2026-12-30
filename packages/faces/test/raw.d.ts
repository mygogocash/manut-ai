// Vite's `?raw` import gives a file's text as written: the tests read the brand mark, the redesign's tokens, the approved
// Cast SVGs and this package's stylesheet this way, since the package has no Node types to read them with `fs`.
declare module "*?raw" {
  const text: string;
  export default text;
}

interface ImportMeta {
  glob(pattern: string, options: { query: "?raw"; import: "default"; eager: true }): Record<string, string>;
}
