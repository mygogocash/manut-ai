// Vite's `?raw` import gives a file's text as written. The table's test reads secrets.cases.json this way, to check what the
// file holds before it is parsed (item 203); this package has no Node types to read it with `fs`.
declare module "*?raw" {
  const text: string;
  export default text;
}
