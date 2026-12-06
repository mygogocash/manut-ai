import { defineConfig } from "vitest/config";

// Vitest leaves every stylesheet empty in tests unless told otherwise, `?raw` text included. test/css.test.ts reads this
// package's own stylesheet as text to hold its moves to the Motion board, so that read keeps its text.
export default defineConfig({
  test: {
    css: { include: [/\.css\?raw$/] },
  },
});
