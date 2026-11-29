import { bootstrapDesktop } from "./windows/bootstrap";

// The one entry of every window. What a window runs is decided in `windows/bootstrap.ts`, after the shell has said which
// window it is; the start-up this file used to hold, which only the owner window may run, is `windows/main.tsx`. An error
// of that start-up is left unhandled, as it was when it ran at the top of this module, so the console and the page's own
// error report (`report/errors.ts`) still see it.
void bootstrapDesktop();
