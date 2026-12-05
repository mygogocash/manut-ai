/// The switch that puts `/app/` in the mobile shell (item 336, docs/decisions/336-mobile-shell.md), off by default so alpha
/// stays releasable while items 337 to 340 are built. With it off, `/app/` is exactly as before, and the shell's code is
/// left out of the build: Vite writes both values below into the bundle as constants, so the branch that loads the shell
/// is dropped.
///
/// - `VITE_MOBILE_SHELL=1` at build or dev time turns it on for every page load.
/// - On the dev server only, `?shell=1` turns it on for that page, so the browser specs (e2e/shell.spec.ts) run the shell
///   beside every other spec on the one server. A production build never reads the address for it.
export const MOBILE_SHELL: boolean =
  import.meta.env.VITE_MOBILE_SHELL === "1" ||
  (import.meta.env.DEV && typeof location !== "undefined" && new URLSearchParams(location.search).get("shell") === "1");
