// Vite's `?raw` import gives a file's text as written. `cases.test.ts` reads cases.json this way, to check that the file is
// exactly what the package answers now (item 215); this package has no Node types to read it with `fs`.
declare module "*?raw" {
  const text: string;
  export default text;
}
