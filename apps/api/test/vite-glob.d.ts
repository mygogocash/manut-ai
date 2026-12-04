// Vite's `import.meta.glob`, which the Worker's tests run through (vitest.config.ts), as far as test/noShop.test.ts uses it:
// every source file as text. The `vite` package is not a dependency of this app, so its types are not loaded.
interface ImportMeta {
  glob(pattern: string | string[], options: { query: string; import: string; eager: true }): Record<string, unknown>;
}
