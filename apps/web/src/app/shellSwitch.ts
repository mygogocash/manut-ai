/// The switch that puts `/app/` in the upgraded responsive shell (default on since Wave 6).
///
/// - `VITE_MOBILE_SHELL=0` at build or dev time opts out to the legacy layout for every page load.
/// - On the dev server only, `?shell=0` opts out for that page so legacy specs and tests can still verify the fallback.
///   A production build never reads the address for it.
export const MOBILE_SHELL: boolean =
  import.meta.env.VITE_MOBILE_SHELL !== "0" &&
  !(import.meta.env.DEV && typeof location !== "undefined" && new URLSearchParams(location.search).get("shell") === "0");
