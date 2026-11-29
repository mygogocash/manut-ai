import { expect, it } from "vitest";
import { build } from "vite";
import { fileURLToPath } from "node:url";
import { assertNoLookbehind } from "./bundleCompatibility";
it("refuses both lookbehind forms in any chunk, and refuses an empty scan", () => {
  for (const code of ["const re = /(?<=a)b/;", "const re = /(?<!a)b/;"]) expect(() => assertNoLookbehind([{ fileName: "lazy.js", code }])).toThrow("lookbehind");
  expect(() => assertNoLookbehind([])).toThrow("No built");
  expect(() => assertNoLookbehind([{ fileName: "safe.js", code: "const re = /a(?=b)/;" }])).not.toThrow();
});
it("builds the desktop and scans every emitted JavaScript chunk for macOS 11 lookbehind incompatibility", async () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const result = await build({ root, configFile: `${root}/vite.config.ts`, logLevel: "error", build: { write: false, sourcemap: false } });
  const outputs = Array.isArray(result) ? result : [result];
  const chunks = outputs.flatMap((out) => "output" in out ? out.output.filter((item) => item.type === "chunk") : []);
  expect(chunks.length).toBeGreaterThan(1);
  expect(chunks.some((c) => c.fileName.includes("CodeMirrorFile"))).toBe(true);
  assertNoLookbehind(chunks);
}, 120_000);
