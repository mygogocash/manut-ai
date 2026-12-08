import { defineConfig } from "vitest/config";

// The controls are tested in a browser's document (jsdom) through testing-library, as the web app's components are, so
// a test presses, types and waits as a person would. The stylesheet and token tests read their files with node:fs.
export default defineConfig({
  test: {
    // Creates jsdom once per worker thread while keeping per-file VM isolation, avoiding 14 separate jsdom startups.
    pool: "vmThreads",
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    include: ["test/**/*.test.{ts,tsx}"],
    restoreMocks: true,
  },
});
