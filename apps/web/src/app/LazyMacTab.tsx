// Dedicated dynamic entry for the Your Mac tab so Vite/Rolldown never merges `@manut/mobile-ui`'s barrel with
// sibling HTML entries (such as E2E harnesses) when `/app/` lazily loads `MacTab`.
export { MacTab as default } from "@manut/mobile-ui";
