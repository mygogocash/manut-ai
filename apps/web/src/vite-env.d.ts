/// <reference types="vite/client" />

interface ImportMetaEnv {
  /// The API's origin, or `same-origin` for the API that served the page (the Worker build, `build:worker`).
  /// Absent or empty runs the app on the in-memory fake (practice mode).
  readonly VITE_API_ORIGIN?: string;
  /// `1` puts the owner's web app in the mobile shell (item 336, src/app/shellSwitch.ts). Off when absent.
  readonly VITE_MOBILE_SHELL?: string;
  /// Optional millisecond delay on the practice fake's answers, set only by the E2E server (e2e/serve.mjs).
  /// Absent or invalid keeps human practice mode at 300ms; live mode (VITE_API_ORIGIN set) ignores it.
  readonly VITE_PRACTICE_LATENCY_MS?: string;
}
