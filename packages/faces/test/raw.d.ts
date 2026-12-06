// Vite's `?raw` import gives a file's text as written: the tests read the brand mark, the redesign's tokens and this package's
// stylesheet this way, since the package has no Node types to read them with `fs`.
declare module "*?raw" {
  const text: string;
  export default text;
}
