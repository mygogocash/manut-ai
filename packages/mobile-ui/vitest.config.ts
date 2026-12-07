import { defineConfig } from "vitest/config";

// The views are tested in a browser's document (jsdom) through testing-library, as the phone's and the web's are, with the
// web app's setup (its cleanup and its three-second waits), which these tests were written against in apps/phone.
//
// Vitest leaves every stylesheet empty in tests unless told otherwise, `?raw` text included. test/shellCss.test.ts reads the
// frame's stylesheet and the kit's as text, so those reads keep their text; stylesheets imported for a view stay empty.
export default defineConfig({
  test: {
    // Creates jsdom once per worker thread while keeping per-file VM isolation, avoiding 48 separate jsdom startups.
    pool: "vmThreads",
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    include: ["test/**/*.test.{ts,tsx}"],
    restoreMocks: true,
    css: { include: [/\.css\?raw$/] },
  },
});
